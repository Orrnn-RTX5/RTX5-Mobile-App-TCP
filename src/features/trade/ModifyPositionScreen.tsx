// =============================================================================
// FILE: src/features/trade/ModifyPositionScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Full interactive screen for adding, editing, or removing the Stop Loss and
// Take Profit price levels on an existing open position. It displays an
// institutional position overview banner, live Bid/Ask quote deck with spread,
// precision Stop Loss and Take Profit cards with quick pip presets (+/- 10, 25,
// 50, 100 pips) and estimated dollar risk/reward, and a searchable
// symbol/position picker sheet in the top-right corner.
//
// HOW IT WORKS:
// 1. Performance isolation: Splits the screen into memoized regions — the
//    interactive Stop Loss / Take Profit cards (`StopLevelCard`, reacting
//    instantly to taps without unnecessary re-renders on unrelated quote ticks)
//    and `ModifyPositionPickerSheetHost` (owning its own sheet visibility).
// 2. Price snapping & validation: Uses broker `tickSize` from `useInstrumentMeta`
//    to snap prices cleanly, validates side-of-market and broker stops/freeze
//    distances (`validatePositionLevelChange`), and disables submission when the
//    live quote is stale, the broker capability is locked, or the account is
//    Investor read-only.
// 3. Coordinator-owned submission: On tap of "Modify Position", synchronously
//    hands the job to `submitModifyPosition` (from `modifyPositionCoordinator`)
//    and closes the screen immediately for snappy feel. The coordinator owns the
//    PUT request + authoritative reconciliation beyond this screen's lifetime and
//    pops an alert only if something went wrong (`rejected`, `changed_elsewhere`,
//    `position_unavailable`, `rate_limited`, or `unknown`).
//
// WORDS USED:
// - Stop Loss: Protection price that closes a losing trade automatically.
// - Take Profit: Target price that closes a winning trade automatically.
// - Pip / Tick size: Smallest price increment (`tickSize`) and standard trading
//   step (`pipSize = tickSize * 10`) used by the -/+ steppers and preset chips.
// - Stops level / Freeze level: Broker minimum distances around live Bid/Ask
//   within which Stop Loss or Take Profit cannot be placed or modified.
// - Reconciliation: Re-reading open positions from the broker right after
//   sending a modify request to verify the exact saved protection values.
// - Hosted vs Routed mode: Can open inside `TradePositionActionHost` overlay
//   (`hosted={true}`) or as a standard navigation route (`hosted={false}`).
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Trade Feature UI: ModifyPositionScreen
 *
 * Screen used to adjust the Stop Loss and Take Profit parameters
 * of an already active position or pending order.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { useShallow } from 'zustand/shallow';
import {
  ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppForeground } from '../../hooks/useAppForeground';
import { normalizeSymbol } from '../../domain/symbols';
import { useInstrumentMeta } from '../../query/instruments';
import { useMarketSymbols } from '../../query/market';
import { DEFAULT_CHART_SYMBOLS, resolveChartSymbolFullName } from '../chart/chartSymbolMetadata';
import { splitFormattedChartTradePrice } from '../chart/components/ChartTradeButtonsFeature/pricePresentation';
import { normalizePriceDigits, resolveDecimalsFromPriceStep } from '../../utils/pricePrecision';
import { usePositionsState } from '../../state/positionsState';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import { useUserPreferences } from '../../state/userPreferences';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTheme, ThemeColors } from '../../ui/theme/useTheme';
import { ActionSheet } from '../../ui/components/ActionSheet';
import { findPositionById } from './tradeFlow';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS, runImmediateAction } from '../../utils/actionLatency';
import { formatBrokerPrice } from '../../utils/brokerPrice';
import { validatePositionLevelChange } from './positionLevelValidation';
import { safeRouterBack } from '../../utils/navigation';
import { useTranslation } from '../../i18n/useTranslation';
import {
  isStopTargetOnCorrectSide,
  resolveStopTargetPresetPrice,
  snapStopTargetToTickSize,
} from './modifyPositionStopDistance';
import {
  classifyTradingError,
  createFrontendTradingError,
  formatTradingErrorFeedback,
} from '../../api/tradingErrors';
import { hideTradePositionActionHost } from './tradePositionActionHostController';
import { useExecutableQuote } from '../quotes/useExecutableQuote';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  type QuoteActionAvailability,
} from '../../market/quoteIntegrity';
import {
  captureModifyPositionSessionKey,
  isModifyPositionSessionKeyCurrent,
  submitModifyPosition,
  useModifyPositionTicketState,
} from './modifyPositionCoordinator';
import {
  getActiveSltpUnavailableMessage,
  isExistingPositionModifyBackendLocked,
  isPendingOrderTypeBackendLocked,
  SLTP_COMING_SOON_TITLE,
} from './tradeBackendCapabilities';
import { requestOrrnnDemoTradeAuth } from './tradeAuthPrompt';
import { blockInvestorTradeAction, useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';
import { CHART_ORDER_TYPES, type ChartOrderType } from '../chart/chartTradeOrderUtils';
import { ModifyPositionIosLayout, ModifyPositionIosLoadingView } from './ModifyPositionIosLayout';
import { EmbeddedOrderTicketScreen } from './OrderTicketScreen';

const MODIFY_POSITION_IOS_LAYOUT = Platform.OS === 'ios';
const SETTINGS_DARK_BACKGROUND = '#121212';
const MODIFY_POSITION_QUOTE_COMMIT_INTERVAL_MS = 50;

// Defers non-critical post-save work (such as toggling chart overlays) until after the close-screen animation finishes painting.
const runAfterModifyClosePaint = (action: () => void) => {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(() => {
      // rAF runs before the frame is painted. The macrotask keeps optimistic
      // store updates and preference persistence out of the close frame.
      setTimeout(action, 0);
    });

    return;
  }

  setTimeout(action, 0);
};

type PositionsStoreSlice = ReturnType<typeof usePositionsState.getState>;
type PositionRecord = PositionsStoreSlice['positions'][number];

type RetainedModifyPositionState = Readonly<{
  position: PositionRecord | undefined;
  positions: PositionsStoreSlice['positions'];
  pickerKey: string;
}>;

function isSameEditedPositionFields(
  prev: PositionRecord | undefined,
  next: PositionRecord | undefined,
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    String(prev.id) === String(next.id)
    && prev.symbol === next.symbol
    && prev.side === next.side
    && prev.volume === next.volume
    && prev.openPrice === next.openPrice
    && prev.sl === next.sl
    && prev.tp === next.tp
  );
}

function buildPositionPickerIdentityKey(positions: PositionsStoreSlice['positions']): string {
  if (positions.length === 0) return '';
  const parts = new Array<string>(positions.length);
  for (let i = 0; i < positions.length; i += 1) {
    const p = positions[i];
    parts[i] = `${p.id}|${p.symbol}|${p.side}|${p.volume}|${p.openPrice}`;
  }
  return parts.join(';');
}

const MODIFY_PRESET_PIPS = [10, 25, 50, 100] as const;

type StopLevelCardProps = Readonly<{
  kind: 'sl' | 'tp';
  color: string;
  title: string;
  mainText: string;
  hugeText: string;
  hasImpact: boolean;
  marketPointsRounded: number;
  usdText: string;
  sign: string;
  distanceInvalid: boolean;
  highlighted: boolean;
  pipSize: number;
  positionId: string | number;
  positionSide: 'buy' | 'sell';
  rawValue: number | null;
  inputText: string | null;
  inputRef: React.RefObject<TextInput | null>;
  minCardWidth: number;
  onStep: (delta: number) => void;
  onPreset: (pips: number) => void;
  onChangeText: (text: string) => void;
  onClear: () => void;
  onBlur: () => void;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
  t: (key: string) => string;
}>;

// Memoized Android Stop Loss / Take Profit editor card receiving primitive impact props
// so 20 Hz quote ticks bail out when displayed distance, estimate, and side validity do not change.
const StopLevelCard = memo(function StopLevelCard({
  kind,
  color,
  title,
  mainText,
  hugeText,
  hasImpact,
  marketPointsRounded,
  usdText,
  sign,
  distanceInvalid,
  highlighted,
  pipSize,
  positionId,
  positionSide,
  rawValue,
  inputText,
  inputRef,
  minCardWidth,
  onStep,
  onPreset,
  onChangeText,
  onClear,
  onBlur,
  styles,
  T,
  t,
}: StopLevelCardProps) {
  const distanceColor = distanceInvalid ? T.trading.sell.primary : T.text;
  const cardBorderColor = distanceInvalid ? T.trading.sell.primary : highlighted ? color : T.border;

  return (
    <View
      style={[
        styles.stepperCard,
        {
          flexGrow: 1,
          flexShrink: 0,
          flexBasis: minCardWidth,
          maxWidth: '100%',
          borderColor: cardBorderColor,
        },
      ]}
    >
      <View style={[styles.stepperAccent, { backgroundColor: color }]} />

      {/* Card Header */}
      <View style={styles.stepperHead}>
        <View style={styles.stepperHeadLeft}>
          <View style={[styles.stepperStatusDot, { backgroundColor: color }]} />
          <Text style={styles.stepperLabel} maxFontSizeMultiplier={1.3} numberOfLines={1}>{title}</Text>
        </View>
        {rawValue !== null ? (
          <Pressable
            testID={`modify-position-${kind}-clear`}
            onPress={onClear}
            latencyLabel={`modifyPosition.${kind}.clear`}
            latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
            hitSlop={0}
            style={({ pressed }) => [
              styles.stepperClear,
              pressed && styles.stepperControlPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`${title} ${t('Clear')}`}
          >
            <Ionicons name="close-circle" size={18} color={T.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {/* Hero Price Row */}
      <View style={styles.stepperPriceRow}>
        <Pressable
          testID={`modify-position-${kind}-step-down`}
          onPress={() => onStep(-pipSize * 10)}
          latencyLabel={`modifyPosition.${kind}.stepDown`}
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          hitSlop={0}
          style={({ pressed }) => [
            styles.stepperSquareBtn,
            pressed && styles.stepperControlPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${title} ${t('Decrease')}`}
        >
          <Ionicons name="remove" size={18} color={color} />
        </Pressable>

        <View
          style={[
            styles.stepperPriceWrap,
            distanceInvalid && { borderColor: T.trading.sell.primary },
          ]}
        >
          {rawValue !== null ? (
            <Text
              style={[styles.stepperPriceMain, { color }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              maxFontSizeMultiplier={1.25}
            >
              {mainText}
              <Text style={[styles.stepperPriceHuge, { color }]}>{hugeText}</Text>
            </Text>
          ) : (
            <Text style={styles.stepperPriceEmpty} maxFontSizeMultiplier={1.25} numberOfLines={1}>{t('Not set')}</Text>
          )}
          <TextInput
            ref={inputRef}
            testID={`modify-position-${kind}-input`}
            accessibilityLabel={`${title} for position ${positionId}`}
            style={styles.stepperHiddenInput}
            keyboardType="numeric"
            value={inputText ?? (rawValue !== null ? rawValue.toString() : '')}
            onChangeText={onChangeText}
            onBlur={onBlur}
            placeholder="0"
            placeholderTextColor="transparent"
          />
        </View>

        {/* Step-up "+" button nudges the price upward by 10 pips. */}
        <Pressable
          testID={`modify-position-${kind}-step-up`}
          onPress={() => onStep(pipSize * 10)}
          latencyLabel={`modifyPosition.${kind}.stepUp`}
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          hitSlop={0}
          style={({ pressed }) => [
            styles.stepperSquareBtn,
            pressed && styles.stepperControlPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${title} ${t('Increase')}`}
        >
          <Ionicons name="add" size={18} color={color} />
        </Pressable>
      </View>

      {/* Quick preset chips */}
      <View style={styles.stepperChipRow}>
        {MODIFY_PRESET_PIPS.map((p) => (
          <Pressable
            key={p}
            testID={`modify-position-${kind}-preset-${p}`}
            onPress={() => onPreset(p)}
            latencyLabel={`modifyPosition.${kind}.preset.${p}`}
            latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
            style={({ pressed }) => [
              styles.stepperChip,
              pressed && styles.stepperControlPressed,
            ]}
            hitSlop={0}
            accessibilityRole="button"
            accessibilityLabel={`${title} ${p}`}
          >
            <Text style={[styles.stepperChipText, { color }]} maxFontSizeMultiplier={1.25} numberOfLines={1}>
              {positionSide === 'buy'
                ? (kind === 'sl' ? '−' : '+')
                : (kind === 'sl' ? '+' : '−')}
              {p}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.stepperFootDivider} />

      {/* Footer: market-point distance + $ impact */}
      <View style={styles.stepperFootRow}>
        <Text style={styles.stepperFootLabel} maxFontSizeMultiplier={1.3}>{t('Distance')}</Text>
        <Text style={[styles.stepperFootValue, hasImpact && { color: distanceColor }]} maxFontSizeMultiplier={1.3}>
          {hasImpact ? `${marketPointsRounded} ${t('ticks')}` : '—'}
        </Text>
      </View>
      {distanceInvalid ? (
        <Text style={styles.stepperDistanceError} accessibilityRole="alert">
          {t('Stop Loss or Take Profit is on the wrong side of the live closing price. Orders are executed by the broker.')}
        </Text>
      ) : null}
      <View style={styles.stepperFootRow}>
        <Text style={styles.stepperFootLabel} maxFontSizeMultiplier={1.3}>{kind === 'sl' ? t('Est. Loss') : t('Est. Profit')}</Text>
        <Text style={[styles.stepperFootValue, hasImpact && { color }]} maxFontSizeMultiplier={1.3}>
          {hasImpact ? `${sign}$${usdText}` : '—'}
        </Text>
      </View>
    </View>
  );
});

export type ModifyPositionScreenProps = Readonly<{
  hosted?: boolean;
  hostedActive?: boolean;
  hostedPositionId?: string | null;
  hostedProtectionLevel?: 'tp' | 'sl' | null;
  onHostedBack?: () => void;
}>;

const VALID_POSITIVE_DECIMAL_INPUT_RE = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/** Validates raw SL/TP text input; empty or null represents blank/cleared, while non-numeric, lone ".", or negative text is rejected. */
export function isValidModifyStopInputText(rawText: string | null): boolean {
  if (rawText === null) return true;
  const trimmed = rawText.trim();
  if (trimmed === '') return true;
  if (!VALID_POSITIVE_DECIMAL_INPUT_RE.test(trimmed)) return false;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) && numeric >= 0;
}

// Formats a broker price and splits off its emphasized pip digits (for example "1.08" + "45") for hero price displays.
function formatModifyPrice(val: number, decimals: number) {
  if (!Number.isFinite(val) || val <= 0) {
    return { main: '—', huge: '' };
  }

  const parts = splitFormattedChartTradePrice(formatBrokerPrice(val, decimals));
  return { main: parts.leading, huge: parts.trailing };
}

type ModifyPositionPickerSheetHostHandle = {
  open: () => void;
};

type ModifyPositionPickerSheetHostProps = {
  actions: ComponentProps<typeof ActionSheet>['actions'];
};

const MODIFY_POSITION_PICKER_VISUAL_KEY = 'modifyPosition.positionPicker';

// One shared empty list: a fresh `[]` per render would defeat every memo
// keyed on the symbol catalog while it is still loading.
const EMPTY_MARKET_SYMBOLS: string[] = [];

/**
 * Route-local sheet host for the header dollar menu. It owns only picker
 * visibility, so opening the menu never reconciles the live quote and
 * Stop Loss / Take Profit form, and their 20 fps quote commits never re-render
 * the open sheet. Presentation and entry motion match the Chart Drawing Tools sheet.
 */
const ModifyPositionPickerSheetHost = memo(forwardRef<
  ModifyPositionPickerSheetHostHandle,
  ModifyPositionPickerSheetHostProps
>(function ModifyPositionPickerSheetHost({ actions }, ref) {
  const { t } = useTranslation();
  const [positionPickerOpen, setPositionPickerOpen] = useState(false);
  const open = useCallback(() => setPositionPickerOpen(true), []);
  const close = useCallback(() => setPositionPickerOpen(false), []);

  useImperativeHandle(ref, () => ({ open }), [open]);

  if (!positionPickerOpen) {
    return null;
  }

  return (
    <ActionSheet
      visible={positionPickerOpen}
      onClose={close}
      title={t('Select Symbol')}
      searchable
      compactText
      searchPlaceholder={t('Search symbols...')}
      presentation="mt5Plain"

      // Mount only the opening viewport; the list supplies the rest on scroll.
      deferOffscreenActions
      maximumVisibleActionRows={9}
      detent="large"
      instantOpen

      // Same UI-thread slide-up as the Chart Drawing Tools sheet, so the
      // motion stays smooth while this screen keeps committing live quotes.
      entryMotion="mt5Slide"
      immediateHostHideOnClose
      visualKey={MODIFY_POSITION_PICKER_VISUAL_KEY}
      runActionAfterClose={false}

      // Keep the sheet fixed when the search keyboard opens (no rise/jump);
      // the keyboard just overlays the lower part of the list. Mirrors the
      // chart symbol picker fix (ChartScreen.native handleOpenSymbolPicker).
      keepFullHeightOnKeyboard
      actions={actions}
    />
  );
}));

/**
 * Screen used to adjust the Stop Loss (SL) and Take Profit (TP) parameters for an active, open position.
 */
export function ModifyPositionScreen({
  hosted = false,
  hostedActive = true,
  hostedPositionId = null,
  hostedProtectionLevel = null,
  onHostedBack,
}: ModifyPositionScreenProps = {}) {
  const params = useLocalSearchParams<{ positionId?: string }>();
  const routePositionId = Array.isArray(params.positionId)
    ? params.positionId[0]
    : params.positionId;

  const [hostedSelectedPositionId, setHostedSelectedPositionId] = useState<string | null>(
    hostedPositionId,
  );

  // Sync local selection when this screen is opened in hosted overlay mode for a new position ID.
  useEffect(() => {
    if (hosted) {
      setHostedSelectedPositionId(hostedPositionId);
    }
  }, [hosted, hostedPositionId]);

  const positionId = hosted
    ? (hostedSelectedPositionId ?? undefined)
    : routePositionId;

  const insets = useSafeAreaInsets();
  const { width: windowWidth, fontScale: windowFontScale } = useWindowDimensions();
  const effectiveFontScale = Number.isFinite(windowFontScale) && windowFontScale > 0 ? Math.max(1, windowFontScale) : 1;
  const minCardWidth = Math.round(210 * effectiveFontScale);
  const [heroRowWidth, setHeroRowWidth] = useState(0);
  const availableHeroWidth = heroRowWidth > 0 ? heroRowWidth : Math.max(0, windowWidth - 32);
  const compactHeroPrice = availableHeroWidth > 0 && availableHeroWidth < Math.round(310 * Math.min(effectiveFontScale, 1.3));
  const { t } = useTranslation();
  const investorReadOnly = useInvestorReadOnlySession();
  const isDark = useIsDarkTheme();
  const themeActive = !hosted || hostedActive;
  const T = useTheme({ active: themeActive });
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const SL_COLOR = T.trading.loss;
  const TP_COLOR = T.trading.profit;
  const routeFocused = useIsFocused();
  const isScreenFocused = hosted ? hostedActive : routeFocused;
  const appForeground = useAppForeground();

  // Narrow positions subscription to the edited ticket's structural fields plus picker identity key
  // so P/L-only ticks on unrelated positions (or the edited position) never trigger re-renders here,
  // and freeze reads while hosted offscreen.
  const normalizedPositionId = Array.isArray(positionId) ? positionId[0] : positionId;
  const retainedPositionStateRef = useRef<RetainedModifyPositionState | null>(null);
  if (retainedPositionStateRef.current === null) {
    const initialPositionState = usePositionsState.getState();
    const initialEdited =
      findPositionById(initialPositionState.positions, normalizedPositionId)
      ?? (normalizedPositionId ? initialPositionState.positionSnapshots[normalizedPositionId] : undefined);
    retainedPositionStateRef.current = {
      position: initialEdited,
      positions: initialPositionState.positions,
      pickerKey: buildPositionPickerIdentityKey(initialPositionState.positions),
    };
  }

  const positionState = usePositionsState(
    useShallow((state): RetainedModifyPositionState => {
      const prev = retainedPositionStateRef.current as RetainedModifyPositionState;
      if (!isScreenFocused) {
        return prev;
      }
      const rawEdited =
        findPositionById(state.positions, normalizedPositionId)
        ?? (normalizedPositionId ? state.positionSnapshots[normalizedPositionId] : undefined);
      const stableEdited = isSameEditedPositionFields(prev.position, rawEdited)
        ? prev.position
        : rawEdited;
      const nextPickerKey = buildPositionPickerIdentityKey(state.positions);
      const stablePositions = nextPickerKey === prev.pickerKey ? prev.positions : state.positions;
      if (stableEdited === prev.position && stablePositions === prev.positions && nextPickerKey === prev.pickerKey) {
        return prev;
      }
      return {
        position: stableEdited,
        positions: stablePositions,
        pickerKey: nextPickerKey,
      };
    }),
  );

  if (isScreenFocused) {
    retainedPositionStateRef.current = positionState;
  }

  // Resolve the active open position (falling back to the pre-primed snapshot for instant opening from the Trade tab).
  const positions = positionState.positions;
  const position = positionState.position;

  // Subscribe to the per-ticket save coordinator so we know if a save, reconciliation, or HTTP 429 cooldown is currently active.
  const modifyTicketState = useModifyPositionTicketState(position?.id);
  const [modifyRateLimitClock, setModifyRateLimitClock] = useState(() => Date.now());
  useEffect(() => {
    const retryAfterUntil = modifyTicketState.retryAfterUntil ?? 0;
    const remainingMs = retryAfterUntil - Date.now();
    if (remainingMs <= 0) return undefined;
    const timer = setTimeout(
      () => setModifyRateLimitClock(Date.now()),
      remainingMs + 25,
    );

    return () => clearTimeout(timer);
  }, [modifyTicketState.retryAfterUntil]);

  const coordinatorRateLimited =
    (modifyTicketState.retryAfterUntil ?? 0) > modifyRateLimitClock;
  const coordinatorSaving =
    modifyTicketState.mutationInFlight ||
    modifyTicketState.phase === 'pending';

  const coordinatorReconciling =
    modifyTicketState.activeAttemptId !== undefined &&
    modifyTicketState.phase === 'reconciling';

  const coordinatorBusy = coordinatorSaving || coordinatorReconciling;

  const [stopLoss, setStopLoss] = useState<number | null>(null);
  const [takeProfit, setTakeProfit] = useState<number | null>(null);
  const slInputRef = useRef<TextInput | null>(null);
  const tpInputRef = useRef<TextInput | null>(null);
  const focusedProtectionRef = useRef<string | null>(null);

  // While the hidden numeric input is being typed, the raw text is the source
  // of truth for what the field shows. Deriving the input value from the
  // parsed number erased a trailing decimal point on every keystroke, which
  // made decimal SL/TP edits impossible ("4140." re-rendered as "4140" and the
  // next digit appended to the integer part). Steppers, presets, clear and
  // position reloads all clear the raw text so display follows the number.
  const [slInputText, setSlInputText] = useState<string | null>(null);
  const [tpInputText, setTpInputText] = useState<string | null>(null);
  // iOS Modify Position shares the New Order dropdown so traders can also switch directly into
  // Market Execution or any of the 6 Pending Order types on the same screen.
  const [iosOrderMode, setIosOrderMode] = useState<'modify' | ChartOrderType>('modify');
  const modifySubmittingRef = useRef(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const positionPickerSheetRef = useRef<ModifyPositionPickerSheetHostHandle>(null);

  // Symbol being VIEWED on this sheet (live Bid/Ask quote deck). Defaults to
  // the modified position's symbol; the top-right picker can point it at any
  // market symbol without touching the chart tab's symbol. Stop Loss / Take Profit
  // editing only renders while the viewed symbol matches the position being modified.
  const [viewSymbolOverride, setViewSymbolOverride] = useState<string | null>(null);
  const positionSymbol = normalizeSymbol(position?.symbol ?? '');
  const viewSymbol = viewSymbolOverride ?? positionSymbol;
  const symbolsMatch = viewSymbol === positionSymbol;

  // Auto-focus the SL or TP numeric entry field when opened directly from a specific SL/TP line tap on the Chart screen.
  useEffect(() => {
    if (!hosted || !isScreenFocused || !symbolsMatch || !hostedProtectionLevel || !position
      || position.id !== hostedPositionId) return;

    const focusKey = `${position.id}:${hostedProtectionLevel}`;
    if (focusedProtectionRef.current === focusKey) return;
    const frame = requestAnimationFrame(() => {
      const input = hostedProtectionLevel === 'sl' ? slInputRef.current : tpInputRef.current;
      if (input) {
        focusedProtectionRef.current = focusKey;
        input.focus();
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [hosted, isScreenFocused, symbolsMatch, hostedProtectionLevel, hostedPositionId, position?.id]);

  useEffect(() => {
    // Switching the modified position re-anchors the view to its symbol and resets iOS dropdown to Modify.
    setViewSymbolOverride(null);
    setIosOrderMode('modify');
  }, [positionSymbol, position?.id]);

  useEffect(() => {
    if (!isScreenFocused) {
      setIosOrderMode('modify');
    }
  }, [isScreenFocused]);

  const resolvedLogin = resolveTradingLoginString();
  const existingPositionModifyLocked = isExistingPositionModifyBackendLocked();

  // Fetch position if not natively loaded in cache (e.g. direct deep link or cold start)
  useEffect(() => {
    if (isScreenFocused && !position && resolvedLogin) {
      void usePositionsState.getState().refreshPositions(resolvedLogin);
    }
  }, [isScreenFocused, position, resolvedLogin]);

  // All editable market anchors come from a fresh, tradable quote for the
  // active broker session. Candles remain chart history only.
  const {
    quote: executableQuote,
    availability: quoteAvailability,
    getCurrentAvailability,
    getCurrentExecutableQuoteState,
  } = useExecutableQuote(
    viewSymbol,
    isScreenFocused && Boolean(viewSymbol),
    MODIFY_POSITION_QUOTE_COMMIT_INTERVAL_MS,
  );

  const isJpy = viewSymbol.includes('JPY');

  // The interactive form mounts with the route so the first visible frame is
  // immediately usable with zero decorative chart overhead.
  const BID = typeof executableQuote?.bid === 'number' && executableQuote.bid > 0
    ? executableQuote.bid
    : 0;

  const ASK = typeof executableQuote?.ask === 'number' && executableQuote.ask > 0
    ? executableQuote.ask
    : 0;

  // Display precision may use the app's harmless formatting fallback. Price
  // mutation steps, however, use only a positive backend tick_size; the app
  // must not invent an executable point/stops/freeze contract.
  // Determine decimal precision for displaying prices (from broker metadata, falling back to 3 digits for JPY pairs or 5 otherwise).
  const { data: instrumentMeta } = useInstrumentMeta(viewSymbol, isScreenFocused);
  const decimals = useMemo(() => {
    const metaDigits = normalizePriceDigits(instrumentMeta?.digits);
    if (metaDigits !== undefined && metaDigits > 0) return metaDigits;
    const stepDigits = resolveDecimalsFromPriceStep(instrumentMeta?.tickSize);
    if (stepDigits !== undefined && stepDigits > 0) return stepDigits;

    return isJpy ? 3 : 5;
  }, [instrumentMeta?.digits, instrumentMeta?.tickSize, isJpy]);

  // Extract the broker's smallest allowed price increment (tick size); one standard pip equals 10 ticks.
  const tickSize = useMemo(() => {
    const rawTickSize = (
      instrumentMeta as (Record<string, unknown> & { tick_size?: unknown }) | undefined
    )?.tick_size;

    const candidates = [instrumentMeta?.tickSize, rawTickSize, executableQuote?.tickSize];
    for (const candidate of candidates) {
      if (
        (typeof candidate === 'number' || typeof candidate === 'string') &&
        String(candidate).trim()
      ) {
        const value = Number(candidate);
        if (Number.isFinite(value) && value > 0) return value;
      }
    }

    return null;
  }, [executableQuote?.tickSize, instrumentMeta]);

  const pipSize = tickSize ? tickSize * 10 : 0;

  // Init Stop Loss and Take Profit from existing position values.
  useEffect(() => {
    if (!position) return;
    setStopLoss(position.sl && position.sl > 0 ? position.sl : null);
    setTakeProfit(position.tp && position.tp > 0 ? position.tp : null);
    setSlInputText(null);
    setTpInputText(null);
  }, [position?.id, position?.sl, position?.tp]);


  /**
   * Navigates back to the previous screen (usually the Trade tab or Chart).
   */
  const handleBack = useCallback(() => {
    if (hosted) {
      if (onHostedBack) {
        onHostedBack();
      } else {
        hideTradePositionActionHost();
      }

      return;
    }

    safeRouterBack(router, '/(tabs)/trade');
  }, [hosted, onHostedBack]);

  // Same elements as the order ticket's top-right symbol picker: the full
  // market symbol list. An open position's symbol is fixed, so choosing a
  // symbol re-targets this sheet to an open position on that symbol (tapping
  // the same symbol again cycles through its positions); symbols without an
  // open position are listed but disabled.
  const { data: marketSymbols = EMPTY_MARKET_SYMBOLS, isFetching: marketSymbolsFetching } =
    useMarketSymbols(isScreenFocused);

  /**
   * Opens a modal allowing the user to select a different open position to modify.
   */
  const handleOpenPositionPicker = useCallback(() => {
    runImmediateAction('modifyPosition.positionPicker.open', () => {
      // Visibility lives in the memoized sheet host, so this tap mounts only
      // the sheet instead of re-rendering the whole live screen.
      positionPickerSheetRef.current?.open();
    });
  }, []);

  /**
   * Callback fired when a new position is selected from the picker, updating the screen to modify the chosen position.
   * The sheet host closes itself once the selected row's action has run.
   */
  const handlePickPosition = useCallback((nextPositionId: string) => {
    setViewSymbolOverride(null);
    if (!nextPositionId || nextPositionId === String(position?.id ?? '')) {
      return;
    }

    if (hosted) {
      setHostedSelectedPositionId(nextPositionId);
      return;
    }

    router.setParams({ positionId: nextPositionId });
  }, [hosted, position?.id]);

  /**
   * Navigates the user to the Chart screen to view the price action of the currently selected position's symbol.
   */
  const handlePickViewSymbol = useCallback((candidate: string) => {
    const normalized = normalizeSymbol(candidate);
    setViewSymbolOverride(normalized && normalized !== positionSymbol ? normalized : null);
  }, [positionSymbol]);

  // Sorted once per symbol catalog. localeCompare is slow on Hermes, so it
  // must not re-run for every positions socket push.
  const sortedMarketSymbols = useMemo(
    () => marketSymbols
      .map((candidate) => normalizeSymbol(candidate))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b)),
    [marketSymbols],
  );

  // Picker rows show only these identity fields. Memoized on the narrowed `positions`
  // reference so 20 Hz quote ticks and P/L-only socket pushes skip re-mapping/joining.
  const positionPickerRowsKey = useMemo(() => {
    const positionPickerRowsKey = positions
      .map((p) => `${p.id}|${p.symbol}|${p.side}|${p.volume}|${p.openPrice}`)
      .join(';');
    return positionPickerRowsKey;
  }, [positions]);

  const positionPickerRows = useMemo(() => positions, [positionPickerRowsKey]);

  // Builds the searchable action list for the top-right "$" picker: open positions let the user switch tickets; other symbols switch the live preview only.
  const positionPickerActions = useMemo(() => {
    const currentPositionId = String(position?.id ?? '');
    const positionsBySymbol = new Map<string, typeof positionPickerRows>();
    for (const p of positionPickerRows) {
      const key = normalizeSymbol(p.symbol);
      if (!key) continue;
      const list = positionsBySymbol.get(key);
      if (list) {
        list.push(p);
      } else {
        positionsBySymbol.set(key, [p]);
      }
    }

    const seen = new Set<string>();
    const symbolOptions: string[] = [];
    const addSymbol = (candidate: string) => {
      const next = normalizeSymbol(candidate || '');
      if (!next || seen.has(next)) {
        return;
      }

      seen.add(next);
      symbolOptions.push(next);
    };

    if (position?.symbol) addSymbol(position.symbol);
    positionPickerRows.forEach((p) => addSymbol(p.symbol));
    sortedMarketSymbols.forEach(addSymbol);
    DEFAULT_CHART_SYMBOLS.forEach(addSymbol);

    if (!symbolOptions.length) {
      return [{
        label: marketSymbolsFetching ? t('Loading symbols...') : t('No symbols available'),
        disabled: true,
      }];
    }

    // Convert each symbol into either a live-preview row (if no open trade exists) or one selectable row per open position.
    return symbolOptions.flatMap((candidate) => {
      const symbolPositions = positionsBySymbol.get(candidate) ?? [];
      if (!symbolPositions.length) {
        const isViewing = !symbolsMatch && candidate === viewSymbol;

        return [{
          label: candidate,
          subtitle: isViewing
            ? `${t('Viewing')} - ${resolveChartSymbolFullName(candidate)}`
            : `${resolveChartSymbolFullName(candidate)} - ${t('No open position')}`,
          onPress: () => handlePickViewSymbol(candidate),
        }];
      }

      return symbolPositions.map((target) => {
        const targetId = String(target.id);
        const targetDecimals = normalizeSymbol(target.symbol) === viewSymbol
          ? decimals
          : (Math.abs(target.openPrice) < 10 ? 4 : 2);

        const targetLabel =
          `${target.side.toUpperCase()} ${(target.volume || 0).toFixed(2)} ` +
          `#${targetId} @ ${formatBrokerPrice(target.openPrice, targetDecimals)}`;

        return {
          label: candidate,
          subtitle: targetId === currentPositionId
            ? `${t('Selected')} - ${targetLabel}`
            : targetLabel,
          onPress: () => handlePickPosition(targetId),
        };
      });
    });
  }, [decimals, handlePickPosition, handlePickViewSymbol, marketSymbolsFetching, position?.id, position?.symbol, positionPickerRows, sortedMarketSymbols, symbolsMatch, t, viewSymbol]);

  // A buy closes at the Bid and a sell closes at the Ask — the broker validates
  // SL/TP against that closing price. The client validates only the correct
  // side and snaps to broker-provided tick size; the broker owns distance rules.
  const closingMarketPrice = position ? (position.side === 'buy' ? BID : ASK) : 0;

  // A retained painted price is display-only once the executable-quote gate
  // expires. Market-anchored edits and submission fail closed below.
  const hasUsableMarketPrice = quoteAvailability.allowed && closingMarketPrice > 0;

  // Reads the freshest executable closing price (Bid for BUY, Ask for SELL) right at button-press time to avoid stale renders.
  const getCurrentClosingMarketPrice = useCallback(() => {
    const current = getCurrentExecutableQuoteState();
    const rawPrice = position
      ? (position.side === 'buy' ? current.quote?.bid : current.quote?.ask)
      : undefined;

    const price = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);

    return {
      availability: current.availability,
      price: Number.isFinite(price) && price > 0 ? price : null,
    } as const;
  }, [getCurrentExecutableQuoteState, position]);

  // Records a blocked-quote telemetry event and shows an inline warning when live prices are stale or missing.
  const reportUnavailableMarketPrice = useCallback((
    availability?: QuoteActionAvailability,
  ) => {
    const currentQuoteAvailability = availability ?? getCurrentAvailability();
    recordBlockedPriceAction('modify_position', currentQuoteAvailability);
    setSubmitMessage(t(
      quoteActionBlockMessage(currentQuoteAvailability)
      || 'A live tradable quote is required before placing this order.',
    ));
  }, [getCurrentAvailability, t]);

  // Rounds any proposed SL or TP price onto the exact broker tick grid so the server does not reject invalid decimals.
  const snapStopTarget = useCallback((value: number): number => {
    if (value === 0) return 0;
    if (!tickSize || !Number.isFinite(value)) return value;
    return snapStopTargetToTickSize(value, tickSize, decimals);
  }, [decimals, tickSize]);

  // Split input-cadence structural SL/TP text validation & tick snapping from live closing-price
  // distance/side checks so quote ticks skip validation completely when no stops are active or
  // when a structural input error is already present.
  const structuralStopValidation = useMemo(() => {
    if (!position) {
      return {
        error: null as string | null,
        snappedSl: 0,
        snappedTp: 0,
        needsLivePriceCheck: false,
      };
    }
    if (!isValidModifyStopInputText(slInputText) || (stopLoss !== null && stopLoss < 0)) {
      return {
        error: t('Stop Loss must be a valid positive price.'),
        snappedSl: 0,
        snappedTp: 0,
        needsLivePriceCheck: false,
      };
    }
    if (!isValidModifyStopInputText(tpInputText) || (takeProfit !== null && takeProfit < 0)) {
      return {
        error: t('Take Profit must be a valid positive price.'),
        snappedSl: 0,
        snappedTp: 0,
        needsLivePriceCheck: false,
      };
    }
    const snappedSl = stopLoss !== null && stopLoss > 0 ? snapStopTarget(stopLoss) : (stopLoss ?? 0);
    const snappedTp = takeProfit !== null && takeProfit > 0 ? snapStopTarget(takeProfit) : (takeProfit ?? 0);
    const prevSl = position.sl ?? 0;
    const prevTp = position.tp ?? 0;
    return {
      error: null as string | null,
      snappedSl,
      snappedTp,
      needsLivePriceCheck: snappedSl > 0 || snappedTp > 0 || prevSl > 0 || prevTp > 0,
    };
  }, [position, slInputText, snapStopTarget, stopLoss, t, takeProfit, tpInputText]);

  const effectiveValidationClosingPrice = structuralStopValidation.needsLivePriceCheck
    ? closingMarketPrice
    : 0;

  // Checks broker stop/freeze distances and ensures SL is on the loss side and TP is on the profit side of the live closing price.
  const validateStopTargets = useCallback((
    marketPrice = effectiveValidationClosingPrice,
  ): string | null => {
    if (!position) return null;
    if (structuralStopValidation.error) {
      return structuralStopValidation.error;
    }
    if (!structuralStopValidation.needsLivePriceCheck || !(marketPrice > 0)) return null;
    const { snappedSl, snappedTp } = structuralStopValidation;
    for (const role of ['sl', 'tp'] as const) {
      const brokerError = validatePositionLevelChange({
        side: position.side, role, proposed: role === 'sl' ? snappedSl : snappedTp,
        previous: (role === 'sl' ? position.sl : position.tp) ?? 0,
        marketPrice, tickSize: tickSize ?? 0, point: instrumentMeta?.point,
        stopsLevel: instrumentMeta?.stopsLevel, freezeLevel: instrumentMeta?.freezeLevel,
      });

      if (brokerError) return brokerError;
    }

    const priceLabel = formatBrokerPrice(marketPrice, decimals);
    if (
      snappedSl > 0 &&
      !isStopTargetOnCorrectSide('sl', position.side, snappedSl, marketPrice)
    ) {
      return position.side === 'buy'
        ? t('Stop Loss must be below the current Bid ({price}) for a buy position.').replace('{price}', priceLabel)
        : t('Stop Loss must be above the current Ask ({price}) for a sell position.').replace('{price}', priceLabel);
    }

    if (
      snappedTp > 0 &&
      !isStopTargetOnCorrectSide('tp', position.side, snappedTp, marketPrice)
    ) {
      return position.side === 'buy'
        ? t('Take Profit must be above the current Bid ({price}) for a buy position.').replace('{price}', priceLabel)
        : t('Take Profit must be below the current Ask ({price}) for a sell position.').replace('{price}', priceLabel);
    }

    return null;
  }, [decimals, effectiveValidationClosingPrice, instrumentMeta, position, structuralStopValidation, t, tickSize]);

  const stopValidationError = useMemo(() => validateStopTargets(), [validateStopTargets]);

  // Prefer the live side-direction banner over a stale submit-time message.
  useEffect(() => {
    if (stopValidationError) {
      setSubmitMessage(null);
    }
  }, [stopValidationError]);

  const requestedSl = snapStopTarget(stopLoss ?? 0);
  const requestedTp = snapStopTarget(takeProfit ?? 0);
  const previousSl = position && Number(position.sl) > 0 ? Number(position.sl) : 0;
  const previousTp = position && Number(position.tp) > 0 ? Number(position.tp) : 0;
  const hasStopChanges = Boolean(
    position && (requestedSl !== previousSl || requestedTp !== previousTp),
  );
  const isSettingOrMovingNonZeroStop = Boolean(
    position && (
      (requestedSl > 0 && requestedSl !== previousSl)
      || (requestedTp > 0 && requestedTp !== previousTp)
    ),
  );
  const isClearingStopOnly = Boolean(
    position
    && !isSettingOrMovingNonZeroStop
    && ((previousSl > 0 && requestedSl === 0) || (previousTp > 0 && requestedTp === 0)),
  );

  // A retained price remains visible for context, but a stale/non-executable
  // quote must disable setting/moving stops (zero-clearing remains allowed).
  // In investor read-only mode, keep the button tappable so pressing it opens
  // the "User Password Required" popup.
  const canModifyBase = Boolean(
    investorReadOnly
    || (
      position
      && symbolsMatch
      && (hasUsableMarketPrice || isClearingStopOnly)
      && !existingPositionModifyLocked
      && !coordinatorBusy
      && !coordinatorRateLimited
    ),
  );

  const canModifyPosition = Boolean(
    investorReadOnly
    || (canModifyBase && !stopValidationError && hasStopChanges),
  );

  /**
   * Incrementally steps the Stop Loss value up or down by a predefined point amount when tapping the +/- buttons.
   */
  const handleStepSl = useCallback((delta: number) => {
    if (!position) return;
    const currentMarket = getCurrentClosingMarketPrice();
    const livePrice = currentMarket.price;
    if (!currentMarket.availability.allowed || livePrice === null) {
      reportUnavailableMarketPrice(currentMarket.availability);
      return;
    }

    if (!tickSize) {
      setSubmitMessage(t('Instrument tick size is unavailable. Wait for broker instrument metadata before setting Stop Loss or Take Profit.'));
      return;
    }

    setSubmitMessage(null);
    setSlInputText(null);
    setStopLoss((prev) => {
      // If setting for the first time, bias it directly against the live matching price for the position side
      let base = prev;
      if (!base) {
        // Auto offset properly based on side
        base = position.side === 'buy' ? livePrice - (pipSize * 100) : livePrice + (pipSize * 100);
      }

      const val = snapStopTarget((base as number) + delta);

      return parseFloat(val.toFixed(decimals));
    });
  }, [
    decimals,
    getCurrentClosingMarketPrice,
    pipSize,
    position,
    reportUnavailableMarketPrice,
    snapStopTarget,
    t,
    tickSize,
  ]);

  /**
   * Incrementally steps the Take Profit value up or down by a predefined point amount when tapping the +/- buttons.
   */
  const handleStepTp = useCallback((delta: number) => {
    if (!position) return;
    const currentMarket = getCurrentClosingMarketPrice();
    const livePrice = currentMarket.price;
    if (!currentMarket.availability.allowed || livePrice === null) {
      reportUnavailableMarketPrice(currentMarket.availability);
      return;
    }

    if (!tickSize) {
      setSubmitMessage(t('Instrument tick size is unavailable. Wait for broker instrument metadata before setting Stop Loss or Take Profit.'));
      return;
    }

    setSubmitMessage(null);
    setTpInputText(null);
    setTakeProfit((prev) => {
      let base = prev;
      if (!base) {
        // Auto offset properly based on side
        base = position.side === 'buy' ? livePrice + (pipSize * 100) : livePrice - (pipSize * 100);
      }

      const val = snapStopTarget((base as number) + delta);

      return parseFloat(val.toFixed(decimals));
    });
  }, [
    decimals,
    getCurrentClosingMarketPrice,
    pipSize,
    position,
    reportUnavailableMarketPrice,
    snapStopTarget,
    t,
    tickSize,
  ]);

  // Applies a quick pip preset button (10, 25, 50, or 100 pips from the current closing price) to either Stop Loss or Take Profit.
  const handleStopTargetPreset = useCallback((kind: 'sl' | 'tp', pips: number) => {
    if (!position) return;
    const currentMarket = getCurrentClosingMarketPrice();
    if (!currentMarket.availability.allowed || currentMarket.price === null) {
      reportUnavailableMarketPrice(currentMarket.availability);
      return;
    }

    if (!tickSize) {
      setSubmitMessage(t('Instrument tick size is unavailable. Wait for broker instrument metadata before setting Stop Loss or Take Profit.'));
      return;
    }

    setSubmitMessage(null);
    const target = snapStopTarget(resolveStopTargetPresetPrice(
      kind,
      position.side,
      currentMarket.price,
      pipSize,
      pips,
    ));

    const normalizedTarget = parseFloat(target.toFixed(decimals));
    if (kind === 'sl') {
      setSlInputText(null);
      setStopLoss(normalizedTarget);
    } else {
      setTpInputText(null);
      setTakeProfit(normalizedTarget);
    }
  }, [
    decimals,
    getCurrentClosingMarketPrice,
    pipSize,
    position,
    reportUnavailableMarketPrice,
    snapStopTarget,
    t,
    tickSize,
  ]);

  const handleSlPreset = useCallback(
    (pips: number) => handleStopTargetPreset('sl', pips),
    [handleStopTargetPreset],
  );

  const handleTpPreset = useCallback(
    (pips: number) => handleStopTargetPreset('tp', pips),
    [handleStopTargetPreset],
  );

  /**
   * Callback fired when the user manually types a new Stop Loss price into the input field.
   */
  const handleSlChange = (text: string) => {
    setSlInputText(text);
    const trimmed = text.trim();
    if (trimmed === '') {
      setStopLoss(null);
      return;
    }

    if (!isValidModifyStopInputText(text)) {
      return;
    }

    const val = Number(trimmed);
    if (Number.isFinite(val)) setStopLoss(val === 0 && !trimmed.includes('.') ? null : val);
  };

  /**
   * Callback fired when the user manually types a new Take Profit price into the input field.
   */
  const handleTpChange = (text: string) => {
    setTpInputText(text);
    const trimmed = text.trim();
    if (trimmed === '') {
      setTakeProfit(null);
      return;
    }

    if (!isValidModifyStopInputText(text)) {
      return;
    }

    const val = Number(trimmed);
    if (Number.isFinite(val)) setTakeProfit(val === 0 && !trimmed.includes('.') ? null : val);
  };

  // Leaving a field commits the typed text to a tick-snapped price and hands
  // the display back to the numeric state.
  const handleSlBlur = useCallback(() => {
    setSlInputText(null);
    setStopLoss((prev) => (prev === null ? null : snapStopTarget(prev)));
  }, [snapStopTarget]);

  const handleTpBlur = useCallback(() => {
    setTpInputText(null);
    setTakeProfit((prev) => (prev === null ? null : snapStopTarget(prev)));
  }, [snapStopTarget]);

  const handleClearSl = useCallback(() => {
    setSlInputText(null);
    setStopLoss(null);
  }, []);

  const handleClearTp = useCallback(() => {
    setTpInputText(null);
    setTakeProfit(null);
  }, []);

  // Stable wrappers for memoized Android StopLevelCard so raw handleSlChange/handleTpChange stay intact.
  const latestTextChangeHandlersRef = useRef({ handleSlChange, handleTpChange });
  latestTextChangeHandlersRef.current = { handleSlChange, handleTpChange };
  const handleSlChangeStable = useCallback((text: string) => {
    latestTextChangeHandlersRef.current.handleSlChange(text);
  }, []);
  const handleTpChangeStable = useCallback((text: string) => {
    latestTextChangeHandlersRef.current.handleTpChange(text);
  }, []);

  /**
   * Submits the requested SL/TP modifications to the trade server and displays a success or error confirmation alert.
   */
  const handleModify = () => {
    // Guard 1: Check demo login gate, investor read-only status, duplicate-submit locks, rate limits, and backend capability locks.
    if (requestOrrnnDemoTradeAuth({
      kind: 'position-action',
      symbol: position?.symbol,
      action: 'modify',
    })) {
      return;
    }

    // Investor (read-only) login: the server would answer 403 INVESTOR_READ_ONLY.
    if (blockInvestorTradeAction(t)) return;
    if (modifySubmittingRef.current || coordinatorBusy) {
      return;
    }

    if (coordinatorRateLimited) {
      setSubmitMessage(t('Wait for the broker retry period before submitting again.'));
      return;
    }

    if (existingPositionModifyLocked) {
      setSubmitMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t(SLTP_COMING_SOON_TITLE),
            t(getActiveSltpUnavailableMessage()),
          ),
        ),
      );

      return;
    }

    if (!position || !symbolsMatch) {
      return;
    }

    // Guard 2: Verify the symbol still has a fresh closing quote (Bid for BUY, Ask for SELL) when setting/moving non-zero stops (zero-clearing does not require a live quote), and re-validate SL/TP inputs, sides & stop distance.
    const currentMarket = getCurrentClosingMarketPrice();
    if ((!currentMarket.availability.allowed || currentMarket.price === null) && !isClearingStopOnly) {
      recordBlockedPriceAction('modify_position', currentMarket.availability);
      const quoteBlockMessage = quoteActionBlockMessage(currentMarket.availability);
      setSubmitMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Market Data Unavailable'),
            t(quoteBlockMessage || 'Wait for a live bid/ask before modifying Stop Loss or Take Profit.'),
          ),
        ),
      );

      return;
    }

    // Typed values bypass the stepper, so re-validate before submitting.
    const distanceError = currentMarket.price !== null
      ? validateStopTargets(currentMarket.price)
      : validateStopTargets(0);
    if (distanceError) {
      setSubmitMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(t('Invalid Stop Levels'), distanceError),
        ),
      );

      return;
    }

    // Guard 3: Confirm active trading login, positive broker tick size, and that at least one SL/TP level actually changed.
    if (!resolvedLogin) {
      setSubmitMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Authentication Error'),
            t('The active trading session is not ready. Reopen the account session and try modifying the position again.'),
          ),
        ),
      );

      return;
    }

    if (isSettingOrMovingNonZeroStop && !tickSize) {
      setSubmitMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Instrument Data Unavailable'),
            t('A positive broker tick size is required before setting Stop Loss or Take Profit. Clearing remains available after the backend quote check passes.'),
          ),
        ),
      );

      return;
    }

    if (requestedSl === previousSl && requestedTp === previousTp) {
      // Closing silently here read as "Modify does nothing" when a typed edit
      // had been mangled back to the old value. Say why nothing was sent.
      setSubmitMessage(t('No Stop Loss or Take Profit changes to submit.'));
      return;
    }

    modifySubmittingRef.current = true;
    const actionSessionKey = captureModifyPositionSessionKey();
    if (!actionSessionKey) {
      modifySubmittingRef.current = false;
      setSubmitMessage(
        formatTradingErrorFeedback(
          createFrontendTradingError(
            t('Authentication Error'),
            t('The active broker session is unavailable. Log in again before modifying a position.'),
          ),
        ),
      );

      return;
    }

    // Step 4: Hand the snapped SL/TP update to the coordinator, exit immediately for low latency, and alert later if reconciliation detects an issue.
    let submission: ReturnType<typeof submitModifyPosition>;
    try {
      // The session-scoped coordinator starts the PUT synchronously, owns it
      // beyond this component's lifetime, and serializes this exact ticket with
      // chart-originated intents.
      submission = submitModifyPosition({
        ticket: position.id,
        symbol: position.symbol,
        accountLogin: resolvedLogin,
        request: {
          price_sl: requestedSl,
          price_tp: requestedTp,
        },
      });
    } catch (error) {
      modifySubmittingRef.current = false;
      const feedback = classifyTradingError(error, { action: 'modify-position' });
      setSubmitMessage(formatTradingErrorFeedback(feedback));

      return;
    }

    // Close immediately for touch latency. Unmount/navigation only detaches
    // this view; it never owns or aborts the dispatched coordinator job.
    try {
      handleBack();
    } catch (error) {
      const feedback = classifyTradingError(error, { action: 'modify-position' });
      Alert.alert(feedback.title, feedback.message);
    }

    runAfterModifyClosePaint(() => {
      if (!isModifyPositionSessionKeyCurrent(actionSessionKey)) {
        return;
      }

      if (requestedSl > 0 || requestedTp > 0) {
        try {
          const preferences = useUserPreferences.getState();
          if (!preferences.chartShowOnChart.slTpLevels) {
            preferences.setChartShowOnChartItem('slTpLevels', true);
          }

          const sideVisibilityKey = position.side === 'buy' ? 'buyTrade' : 'sellTrade';
          if (!preferences.chartShowOnChart[sideVisibilityKey]) {
            preferences.setChartShowOnChartItem(sideVisibilityKey, true);
          }
        } catch {
          // Chart visibility is non-critical and must never cancel/rollback an
          // already-dispatched broker modification.
        }
      }
    });

    // Observe the coordinator's verified final result after the screen closes and surface an alert only for actionable failures.
    void submission
      .then((result) => {
        if (!isModifyPositionSessionKeyCurrent(actionSessionKey)) {
          return;
        }

        if (result.status === 'saved' || result.status === 'superseded' || result.status === 'session_changed') {
          return;
        }

        if (result.status === 'rejected' && result.error) {
          const feedback = classifyTradingError(result.error, { action: 'modify-position' });
          Alert.alert(feedback.title, feedback.message);
          return;
        }

        if (result.status === 'position_unavailable') {
          Alert.alert(
            t('Position Unavailable'),
            t('The selected position is no longer available in the latest broker position list.'),
          );

          return;
        }

        if (result.status === 'changed_elsewhere') {
          Alert.alert(
            t('Position Changed'),
            t('The latest broker position has different Stop Loss and Take Profit values. The app kept those newer observed values.'),
          );

          return;
        }

        if (result.status === 'rate_limited') {
          Alert.alert(t('Rate Limited'), t('Wait for the broker retry period before submitting again.'));
          return;
        }

        Alert.alert(
          t('Outcome Unknown'),
          t('The app could not confirm the final Stop Loss and Take Profit outcome. It refreshed the exact position and did not retry the change automatically.'),
        );
      })
      .finally(() => {
        modifySubmittingRef.current = false;
      });
  };

  // Inactive retained layers skip heavy paint while another screen is visible.
  if (hosted && !isScreenFocused) {
    return <View style={styles.screen} />;
  }

  // Fallback loading view while a deep-linked position finishes loading from the positions store.
  if (!position) {
    if (MODIFY_POSITION_IOS_LAYOUT) {
      return (
        <ModifyPositionIosLoadingView
          T={T}
          isDark={isDark}
          t={t}
          topInset={insets.top}
          onBack={handleBack}
        />
      );
    }

    return (
      <View style={[styles.screen, { paddingLeft: insets.left, paddingRight: insets.right }]}>
        <View style={{ height: insets.top, backgroundColor: isDark ? '#16181D' : '#FFFFFF' }} />
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <Pressable
              onPress={handleBack}
              hitSlop={16}
              style={styles.backBtn}
              accessibilityRole="button"
              accessibilityLabel={t('Go back')}
              activateOnPressIn
              latencyLabel="modifyPosition.back"
              unstable_pressDelay={0}
            >
              <Ionicons name="arrow-back" size={20} color={T.text} />
            </Pressable>
            <View style={styles.headerTitleWrap} pointerEvents="none">
              <Text
                style={styles.headerActionLabel}
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.25}
              >
                {t('Modify Position')}
              </Text>
            </View>
            <View style={styles.headerRightSpacer} />
          </View>
        </View>
        <View style={styles.loaderWrap}>
          <ActivityIndicator color={T.accent} />
          <Text style={[styles.loaderText, { color: T.textMuted }]}>{t('Loading position...')}</Text>
        </View>
      </View>
    );
  }

  const isBuy = position.side === 'buy';
  const positionSideColor = isBuy ? T.trading.buy.primary : T.trading.sell.primary;
  const cleanPositionSymbol = position.symbol.replace(/\//g, '');
  const positionFullName = resolveChartSymbolFullName(position.symbol);

  const bidFmt = formatModifyPrice(BID, decimals);
  const askFmt = formatModifyPrice(ASK, decimals);
  const hasLiveQuote = Number.isFinite(BID) && Number.isFinite(ASK) && BID > 0 && ASK >= BID;
  const spreadPoints = hasLiveQuote
    ? Math.max(0, Math.round((ASK - BID) * Math.pow(10, Math.max(0, decimals))))
    : null;

  const tickTimestamp =
    executableQuote?.feedTickAt
    ?? executableQuote?.lastTickAt
    ?? executableQuote?.lastReceivedAt
    ?? null;

  const iosWarningMessage = existingPositionModifyLocked
    ? t(getActiveSltpUnavailableMessage())
    : submitMessage
      ? submitMessage
      : stopValidationError
        ? stopValidationError
        : (!hasUsableMarketPrice && !isClearingStopOnly)
          ? t(
              quoteActionBlockMessage(quoteAvailability)
              || 'Wait for a live bid/ask before modifying Stop Loss or Take Profit.',
            )
          : (coordinatorBusy || coordinatorRateLimited)
            ? (
                coordinatorRateLimited
                  ? t('Wait for the broker retry period before submitting again.')
                  : t('The previous modification is still being applied to this position.')
              )
            : null;

  return (
    <View style={[styles.screen, (MODIFY_POSITION_IOS_LAYOUT || iosOrderMode !== 'modify') ? undefined : { paddingLeft: insets.left, paddingRight: insets.right }]}>
      {MODIFY_POSITION_IOS_LAYOUT ? (
        iosOrderMode === 'modify' ? (
          <ModifyPositionIosLayout
            T={T}
            isDark={isDark}
            t={t}
            topInset={insets.top}
            bottomInset={insets.bottom}
            leftInset={insets.left}
            rightInset={insets.right}
            active={isScreenFocused && appForeground}
            positionId={String(position.id)}
            positionSide={position.side}
            positionVolume={position.volume}
            positionOpenPrice={position.openPrice}
            viewSymbol={viewSymbol}
            symbolsMatch={symbolsMatch}
            decimals={decimals}
            onBack={handleBack}
            onOpenPositionPicker={handleOpenPositionPicker}
            onSelectOrderType={(nextType) => setIosOrderMode(nextType)}
            stopLoss={stopLoss}
            takeProfit={takeProfit}
            slInputText={slInputText}
            tpInputText={tpInputText}
            slInputRef={slInputRef}
            tpInputRef={tpInputRef}
            fieldsDisabled={existingPositionModifyLocked}
            onStepSlDown={() => handleStepSl(-pipSize * 10)}
            onStepSlUp={() => handleStepSl(pipSize * 10)}
            onStepTpDown={() => handleStepTp(-pipSize * 10)}
            onStepTpUp={() => handleStepTp(pipSize * 10)}
            onSlChange={handleSlChange}
            onTpChange={handleTpChange}
            onSlBlur={handleSlBlur}
            onTpBlur={handleTpBlur}
            onClearSl={() => { setSlInputText(null); setStopLoss(null); }}
            onClearTp={() => { setTpInputText(null); setTakeProfit(null); }}
            bid={BID}
            ask={ASK}
            tickTimestamp={tickTimestamp}
            graphReady={isScreenFocused}
            warningMessage={iosWarningMessage}
            hasValidationError={Boolean(stopValidationError)}
            hasChanges={hasStopChanges}
            canModify={canModifyPosition}
            coordinatorSaving={coordinatorSaving}
            coordinatorReconciling={coordinatorReconciling}
            onModify={handleModify}
          />
        ) : (
          <EmbeddedOrderTicketScreen
            symbol={viewSymbol}
            initialOrderType={iosOrderMode}
            active={isScreenFocused}
            modifyPositionLabel={t('Modify Position')}
            onSelectModifyPosition={() => setIosOrderMode('modify')}
            onBack={handleBack}
          />
        )
      ) : iosOrderMode !== 'modify' ? (
        <EmbeddedOrderTicketScreen
          symbol={viewSymbol}
          initialOrderType={iosOrderMode}
          active={isScreenFocused}
          modifyPositionLabel={t('Modify Position')}
          onSelectModifyPosition={() => setIosOrderMode('modify')}
          onBack={handleBack}
        />
      ) : (
        <>
      <View style={{ height: insets.top, backgroundColor: isDark ? '#16181D' : '#FFFFFF' }} />

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <Pressable
            onPress={handleBack}
            hitSlop={16}
            style={({ pressed }) => [styles.backBtn, pressed && styles.stepperControlPressed]}
            accessibilityRole="button"
            accessibilityLabel={t('Go back')}
            activateOnPressIn
            latencyLabel="modifyPosition.back"
            unstable_pressDelay={0}
          >
            <Ionicons name="arrow-back" size={20} color={T.text} />
          </Pressable>

          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text
              style={styles.headerActionLabel}
              numberOfLines={1}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.25}
            >
              {t('Modify Position')}
            </Text>
            <View style={styles.headerTicketPill}>
              <Text style={styles.headerTicketLabel} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                #{position.id}
              </Text>
            </View>
          </View>

          <Pressable
            testID="modify-position-symbol-picker-button"
            style={({ pressed }) => [styles.positionPickerBtn, pressed && styles.stepperControlPressed]}
            onPress={handleOpenPositionPicker}
            activateOnPressIn
            activateOnTouchStart
            latencyLabel="modifyPosition.positionPicker.open"
            hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={t('Select Symbol')}
          >
            <Ionicons name="logo-usd" size={18} color={T.accent} />
          </Pressable>
        </View>
      </View>

      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: 14 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        bounces={false}
        alwaysBounceVertical={false}
        overScrollMode="never"
        contentInsetAdjustmentBehavior="never"
      >
        {/* Institutional Position Overview Banner */}
        <View style={styles.positionBanner}>
          <View style={[styles.positionBannerAccent, { backgroundColor: positionSideColor }]} />
          <View style={styles.positionBannerBody}>
            <View style={styles.positionBannerTop}>
              <View style={styles.positionBannerIdentity}>
                <View
                  style={[
                    styles.positionSidePill,
                    isBuy ? styles.positionSidePillBuy : styles.positionSidePillSell,
                  ]}
                >
                  <Text
                    style={[styles.positionSidePillText, { color: positionSideColor }]}
                    maxFontSizeMultiplier={1.2}
                  >
                    {position.side.toUpperCase()}
                  </Text>
                </View>
                <Text style={styles.positionSymbolText} numberOfLines={1} maxFontSizeMultiplier={1.25}>
                  {cleanPositionSymbol}
                </Text>
                <Text style={styles.positionVolumeText} numberOfLines={1} maxFontSizeMultiplier={1.25}>
                  {position.volume.toFixed(2)} {t('lots')}
                </Text>
              </View>

              <View style={styles.spreadCapsule}>
                <Text style={styles.spreadCapsuleLabel} maxFontSizeMultiplier={1.2}>{t('Spread')}</Text>
                <Text style={styles.spreadCapsuleValue} maxFontSizeMultiplier={1.2}>
                  {spreadPoints !== null ? `${spreadPoints} ${t('pts')}` : '—'}
                </Text>
              </View>
            </View>

            <View style={styles.positionBannerBottom}>
              <Text style={styles.positionInstrumentSub} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                {positionFullName && positionFullName !== cleanPositionSymbol
                  ? positionFullName
                  : `#${position.id}`}
              </Text>
              <View style={styles.positionEntryGroup}>
                <Text style={styles.positionEntryLabel} maxFontSizeMultiplier={1.2}>{t('at')}</Text>
                <Text style={styles.positionEntryValue} maxFontSizeMultiplier={1.25}>
                  {formatBrokerPrice(position.openPrice, decimals)}
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* Viewed-symbol banner — shown while browsing a symbol other than the
            modified position's; live prices below come from that symbol. */}
        {!symbolsMatch && (
          <View style={[styles.viewSymbolBanner, { borderColor: T.border }]}>
            <Ionicons name="eye-outline" size={15} color={T.accent} />
            <Text style={[styles.viewSymbolBannerText, { color: T.text }]}>
              {viewSymbol} — {t('live view. No open position on this symbol.')}
            </Text>
          </View>
        )}

        {/* Order-type switcher on Android mirrors Order screen (Modify Position, Market Execution, and all 6 Pending Order types). */}
        <View style={styles.orderTypeTrack}>
          <ScrollView
            horizontal
            nestedScrollEnabled
            canCancelContentTouches={Platform.OS === 'ios'}
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            style={styles.orderTypeTabsScroll}
            contentContainerStyle={styles.orderTypeTabs}
          >
            <Pressable
              style={[styles.orderTypeTab, styles.orderTypeTabActive, { borderColor: T.trading.buy.primary }]}
              accessibilityRole="button"
              accessibilityLabel={t('Modify Position')}
              accessibilityState={{ selected: true }}
              onPress={() => setIosOrderMode('modify')}
              latencyLabel="modifyPosition.orderType.modify"
            >
              <Text style={[styles.orderTypeTabText, styles.orderTypeTabTextActive]} maxFontSizeMultiplier={1.2}>
                {t('Modify Position')}
              </Text>
            </Pressable>
            {CHART_ORDER_TYPES.map((option) => {
              const isBackendLocked = isPendingOrderTypeBackendLocked(option);
              return (
                <Pressable
                  key={option}
                  style={[styles.orderTypeTab, isBackendLocked && styles.orderTypeTabLocked]}
                  disabled={isBackendLocked}
                  accessibilityRole="button"
                  accessibilityLabel={isBackendLocked ? `${option}. Locked` : option}
                  accessibilityState={{ selected: false, disabled: isBackendLocked }}
                  onPress={() => {
                    if (isBackendLocked) return;
                    setIosOrderMode(option);
                  }}
                  latencyLabel={`modifyPosition.orderType.${option}`}
                >
                  <Text style={styles.orderTypeTabText} maxFontSizeMultiplier={1.2}>{option}</Text>
                  {isBackendLocked ? <Ionicons name="lock-closed" size={12} color={T.textMuted} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Institutional Live Bid / Ask Quote Deck */}
        <View
          style={styles.priceHero}
          onLayout={({ nativeEvent }) => {
            const nextWidth = Math.round(nativeEvent.layout.width);
            if (nextWidth > 0) {
              setHeroRowWidth((current) => (current === nextWidth ? current : nextWidth));
            }
          }}
        >
          <View style={[styles.priceTile, styles.priceTileBid]}>
            <View style={styles.priceLabelRow}>
              <View style={[styles.priceDot, { backgroundColor: T.trading.sell.primary }]} />
              <Text style={styles.priceLabel} maxFontSizeMultiplier={1.2}>{t('BID')}</Text>
            </View>
            <Text
              style={[
                styles.priceNormal,
                compactHeroPrice && styles.priceNormalCompact,
                { color: T.trading.sell.primary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.25}
            >
              {bidFmt.main}<Text style={[styles.priceHuge, compactHeroPrice && styles.priceHugeCompact]}>{bidFmt.huge}</Text>
            </Text>
          </View>

          <View style={styles.priceCenterColumn}>
            <View style={styles.priceCardDivider} />
            <View style={styles.priceSpreadChip}>
              <Text style={styles.priceSpreadChipText} maxFontSizeMultiplier={1.15}>
                {spreadPoints !== null ? String(spreadPoints) : '—'}
              </Text>
            </View>
            <View style={styles.priceCardDivider} />
          </View>

          <View style={[styles.priceTile, styles.priceTileAsk]}>
            <View style={styles.priceLabelRow}>
              <View style={[styles.priceDot, { backgroundColor: T.trading.buy.primary }]} />
              <Text style={styles.priceLabel} maxFontSizeMultiplier={1.2}>{t('ASK')}</Text>
            </View>
            <Text
              style={[
                styles.priceNormal,
                compactHeroPrice && styles.priceNormalCompact,
                { color: T.trading.buy.primary },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              maxFontSizeMultiplier={1.25}
            >
              {askFmt.main}<Text style={[styles.priceHuge, compactHeroPrice && styles.priceHugeCompact]}>{askFmt.huge}</Text>
            </Text>
          </View>
        </View>

        {/* SL / TP Adjusters — memoized Android StopLevelCard with primitive impact props. Only rendered
            while viewing the modified position's own symbol: the stepper math
            (clamping, estimates) is anchored to that symbol's live prices. */}
        {symbolsMatch && (() => {
          const contractSize =
            typeof instrumentMeta?.contractSize === 'number' && instrumentMeta.contractSize > 0
              ? instrumentMeta.contractSize
              : 100000;

          const metaTickSize = instrumentMeta?.tickSize;
          const metaTickValue = instrumentMeta?.tickValue;
          const lots = position.volume || 0;

          // Estimates tick distance, pip count, dollar risk/reward, and side validity for a proposed Stop Loss or Take Profit level.
          const computeImpact = (target: number | null, kind: 'sl' | 'tp') => {
            if (!target || !(closingMarketPrice > 0)) return null;
            const marketPoints = tickSize ? Math.abs(target - closingMarketPrice) / tickSize : 0;
            const distance = Math.abs(target - closingMarketPrice);
            const pips = pipSize > 0 ? Math.round(distance / pipSize) : 0;

            let usd: number;
            if (
              typeof metaTickSize === 'number' && metaTickSize > 0 &&
              typeof metaTickValue === 'number' && metaTickValue > 0
            ) {
              usd = (distance / metaTickSize) * metaTickValue * lots;
            } else {
              const quoteCurrencyAmount = distance * contractSize * lots;
              usd = isJpy && closingMarketPrice > 0
                ? quoteCurrencyAmount / closingMarketPrice
                : quoteCurrencyAmount;
            }

            const sign = kind === 'sl' ? '−' : '+';
            const distanceValid = isStopTargetOnCorrectSide(
              kind,
              position.side,
              target,
              closingMarketPrice,
            );

            return { pips, marketPoints, usd, sign, distanceValid };
          };

          const slImpact = computeImpact(stopLoss, 'sl');
          const tpImpact = computeImpact(takeProfit, 'tp');

          const splitPrice = (val: number | null) => {
            if (val === null) return { main: '—', huge: '' };
            return formatModifyPrice(val, decimals);
          };

          const slParts = splitPrice(stopLoss);
          const tpParts = splitPrice(takeProfit);

          const renderCard = (
            kind: 'sl' | 'tp',
            color: string,
            title: string,
            parts: { main: string; huge: string },
            impact: {
              pips: number;
              marketPoints: number;
              usd: number;
              sign: string;
              distanceValid: boolean;
            } | null,
            onStep: (delta: number) => void,
            onPreset: (pips: number) => void,
            onChangeText: (text: string) => void,
            onClear: () => void,
            rawValue: number | null,
            inputText: string | null,
            onBlur: () => void,
          ) => (
            <StopLevelCard
              kind={kind}
              color={color}
              title={title}
              mainText={parts.main}
              hugeText={parts.huge}
              hasImpact={impact !== null}
              marketPointsRounded={impact ? Math.round(impact.marketPoints) : 0}
              usdText={impact ? impact.usd.toFixed(2) : ''}
              sign={impact ? impact.sign : ''}
              distanceInvalid={Boolean(impact && !impact.distanceValid)}
              highlighted={hostedProtectionLevel === kind}
              pipSize={pipSize}
              positionId={position.id}
              positionSide={position.side}
              rawValue={rawValue}
              inputText={inputText}
              inputRef={kind === 'sl' ? slInputRef : tpInputRef}
              minCardWidth={minCardWidth}
              onStep={onStep}
              onPreset={onPreset}
              onChangeText={onChangeText}
              onClear={onClear}
              onBlur={onBlur}
              styles={styles}
              T={T}
              t={t}
            />
          );

          return (
            <View style={styles.stepperRow}>
              {renderCard('sl', SL_COLOR, t('Stop Loss'), slParts, slImpact, handleStepSl, handleSlPreset, handleSlChangeStable, handleClearSl, stopLoss, slInputText, handleSlBlur)}
              {renderCard('tp', TP_COLOR, t('Take Profit'), tpParts, tpImpact, handleStepTp, handleTpPreset, handleTpChangeStable, handleClearTp, takeProfit, tpInputText, handleTpBlur)}
            </View>
          );
        })()}

        {/* Footer / Controls — submitting protection levels only applies to the position's
            own symbol view */}
        {symbolsMatch && (
        <View style={styles.footer}>
          {existingPositionModifyLocked ? (
            <Text style={styles.validationText} accessibilityRole="alert">
              {t(getActiveSltpUnavailableMessage())}
            </Text>
          ) : submitMessage ? (
            <Text style={styles.validationText} accessibilityRole="alert">{submitMessage}</Text>
          ) : null}

          {/* Keep side-of-market validation visible above Modify even when a
              previous submit message is clear. */}
          {stopValidationError ? (
            <Text style={styles.validationText} accessibilityRole="alert">
              {stopValidationError}
            </Text>
          ) : null}
          {!existingPositionModifyLocked && !submitMessage && !stopValidationError && !hasUsableMarketPrice && !isClearingStopOnly && (
            <Text style={styles.validationText} accessibilityRole="alert">
              {t(
                quoteActionBlockMessage(quoteAvailability)
                || 'Wait for a live bid/ask before modifying Stop Loss or Take Profit.',
              )}
            </Text>
          )}

          {/* The submit button is disabled while the coordinator owns this
              ticket; without a caption that read as a dead, silent button. */}
          {!existingPositionModifyLocked && !submitMessage && !stopValidationError && hasUsableMarketPrice && (coordinatorBusy || coordinatorRateLimited) && (
            <Text style={styles.validationText} accessibilityRole="alert">
              {coordinatorRateLimited
                ? t('Wait for the broker retry period before submitting again.')
                : t('The previous modification is still being applied to this position.')}
            </Text>
          )}

          <View style={styles.disclaimerBox}>
            <Ionicons name="shield-checkmark-outline" size={15} color={T.textMuted} style={styles.disclaimerIcon} />
            <Text style={styles.disclaimer}>
              {t('Prices are snapped only to the broker tick size. Final trading-rule validation is performed by the broker.')}
            </Text>
          </View>
        </View>
        )}
      </ScrollView>

      {/* Sticky bottom submit dock with Saving / Reconciling progress feedback. */}
      {symbolsMatch ? (
        <View style={[styles.submitDock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <Pressable
            testID="modify-position-submit"
            style={({ pressed }) => [
              styles.modifyBtn,
              canModifyPosition && { backgroundColor: positionSideColor },
              pressed && canModifyPosition && { opacity: 0.86 },
              !canModifyPosition && styles.modifyBtnDisabled,
            ]}
            disabled={!canModifyPosition}
            onPress={handleModify}
            activateOnTouchStart
            activateOnPressIn
            unstable_pressDelay={0}
            hitSlop={12}
            latencyLabel="modifyPosition.submit"
            latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
            accessibilityRole="button"
            accessibilityLabel={t('Modify Position')}
            accessibilityState={{ disabled: !canModifyPosition }}
          >
            {coordinatorSaving ? (
              <>
                <ActivityIndicator size="small" color="#FFFFFF" />
                <Text style={styles.modifyText}>{t('Saving…')}</Text>
              </>
            ) : coordinatorReconciling ? (
              <>
                <ActivityIndicator size="small" color="#FFFFFF" />
                <Text style={styles.modifyText}>{t('Reconciling')}</Text>
              </>
            ) : (
              <Text style={[styles.modifyText, !canModifyPosition && styles.modifyTextDisabled]}>
                {t('Modify Position')}
              </Text>
            )}
          </Pressable>
        </View>
      ) : null}
        </>
      )}

      {/* Isolated searchable symbol & open-position picker sheet triggered by the top-right "$" button. */}
      <ModifyPositionPickerSheetHost
        ref={positionPickerSheetRef}
        actions={positionPickerActions}
      />
    </View>
  );
}

// Theme-aware institutional styles for the Modify Position screen header, overview banner, Bid/Ask deck, protection cards, and submit dock.
const makeStyles = (T: ThemeColors, isDark: boolean) => {
  const screenBg = isDark ? SETTINGS_DARK_BACKGROUND : T.bg;
  const headerBg = isDark ? '#16181D' : '#FFFFFF';
  const cardBg = isDark ? '#1B1E24' : T.glass2;
  const insetCardBg = isDark ? '#13161B' : T.glass1;
  const cardBorder = isDark ? 'rgba(255,255,255,0.09)' : T.border;
  const subtleDivider = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)';
  const buyTint = isDark ? 'rgba(52,125,255,0.14)' : 'rgba(37,99,235,0.09)';
  const sellTint = isDark ? 'rgba(239,68,68,0.14)' : 'rgba(220,38,38,0.09)';
  const buyBorderTint = isDark ? 'rgba(52,125,255,0.28)' : 'rgba(37,99,235,0.20)';
  const sellBorderTint = isDark ? 'rgba(239,68,68,0.28)' : 'rgba(220,38,38,0.20)';
  const warningBg = isDark ? 'rgba(239,68,68,0.10)' : 'rgba(220,38,38,0.06)';
  const warningBorder = isDark ? 'rgba(239,68,68,0.28)' : 'rgba(220,38,38,0.22)';

  return StyleSheet.create({
  // Screen container & loading state.
  screen: {
    flex: 1,
    backgroundColor: screenBg,
  },

  loaderWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 24,
    paddingBottom: 28,
  },

  loaderText: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
  },

  scrollView: {
    flex: 1,
    backgroundColor: screenBg,
  },

  scrollContent: {
    flexGrow: 1,
  },

  // Executive header bar (circular back button, bold title + monospace ticket pill, circular symbol picker).
  header: {
    backgroundColor: headerBg,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: cardBorder,
  },

  headerTopRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },

  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: insetCardBg,
    borderWidth: 1,
    borderColor: cardBorder,
  },

  headerRightSpacer: {
    width: 40,
    height: 40,
  },

  positionPickerBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: isDark ? 'rgba(52,125,255,0.14)' : 'rgba(37,99,235,0.08)',
    borderWidth: 1,
    borderColor: buyBorderTint,
  },

  headerTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },

  headerActionLabel: {
    color: T.text,
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.2,
    flexShrink: 1,
  },

  headerTicketPill: {
    backgroundColor: insetCardBg,
    borderWidth: 1,
    borderColor: cardBorder,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },

  headerTicketLabel: {
    color: T.textMuted,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    letterSpacing: 0.2,
  },

  // Institutional position overview banner with 3px directional BUY/SELL accent bar.
  positionBanner: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: cardBorder,
    backgroundColor: cardBg,
    overflow: 'hidden',
  },

  positionBannerAccent: {
    width: 3,
  },

  positionBannerBody: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },

  positionBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },

  positionBannerIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },

  positionSidePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },

  positionSidePillBuy: {
    backgroundColor: buyTint,
    borderColor: buyBorderTint,
  },

  positionSidePillSell: {
    backgroundColor: sellTint,
    borderColor: sellBorderTint,
  },

  positionSidePillText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.6,
  },

  positionSymbolText: {
    color: T.text,
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.1,
  },

  positionVolumeText: {
    color: T.textSub,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
  },

  spreadCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: insetCardBg,
    borderWidth: 1,
    borderColor: cardBorder,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    flexShrink: 0,
  },

  spreadCapsuleLabel: {
    color: T.textMuted,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },

  spreadCapsuleValue: {
    color: T.text,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
  },

  positionBannerBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 10,
    paddingTop: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: subtleDivider,
  },

  positionInstrumentSub: {
    flex: 1,
    minWidth: 0,
    color: T.textMuted,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
  },

  positionEntryGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },

  positionEntryLabel: {
    color: T.textMuted,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
  },

  positionEntryValue: {
    color: T.text,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
  },

  viewSymbolBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: cardBg,
  },

  viewSymbolBannerText: {
    flex: 1,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Order-type pill switcher in subtle surface track.
  orderTypeTrack: {
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 12,
    backgroundColor: insetCardBg,
    borderWidth: 1,
    borderColor: cardBorder,
    paddingVertical: 4,
  },

  orderTypeTabsScroll: {
    flexGrow: 0,
  },

  orderTypeTabs: {
    paddingHorizontal: 4,
    gap: 6,
    alignItems: 'center',
  },

  orderTypeTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
  },

  orderTypeTabActive: {
    backgroundColor: cardBg,
  },

  orderTypeTabLocked: {
    opacity: 0.45,
  },

  orderTypeTabText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    color: T.textSub,
  },

  orderTypeTabTextActive: {
    color: T.text,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  // Institutional two-sided live BID / ASK quote deck with recessed tiles and centered spread divider.
  priceHero: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: cardBg,
    marginHorizontal: 16,
    borderRadius: 14,
    padding: 10,
    marginTop: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: cardBorder,
    gap: 8,
  },

  priceTile: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: insetCardBg,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
  },

  priceTileBid: {
    borderColor: sellBorderTint,
  },

  priceTileAsk: {
    borderColor: buyBorderTint,
  },

  priceCenterColumn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },

  priceCardDivider: {
    width: StyleSheet.hairlineWidth,
    flex: 1,
    backgroundColor: cardBorder,
  },

  priceSpreadChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: insetCardBg,
    borderWidth: 1,
    borderColor: cardBorder,
  },

  priceSpreadChipText: {
    color: T.textSub,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
  },

  priceLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 2,
  },

  priceDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },

  priceLabel: {
    color: T.textMuted,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 0.9,
    includeFontPadding: false,
  },

  priceNormal: {
    width: '100%',
    textAlign: 'center',
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },

  priceNormalCompact: {
    fontSize: FONT_SIZE.title,
  },

  priceHuge: {
    fontSize: FONT_SIZE.displaySm,
    fontWeight: FONT_WEIGHT.bold,
  },

  priceHugeCompact: {
    fontSize: FONT_SIZE.hero,
  },

  // Elevated Stop Loss and Take Profit precision cards (auto-wraps via minCardWidth flexBasis).
  stepperRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    marginHorizontal: 16,
    gap: 12,
    marginBottom: 8,
  },

  stepperCard: {
    paddingTop: 12,
    paddingBottom: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    backgroundColor: cardBg,
    overflow: 'hidden',
    position: 'relative',
  },

  // Crisp 2px top semantic accent stripe.
  stepperAccent: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 2,
  },

  // Card top header with colored semantic status dot, full title, and clear ("x") button.
  stepperHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    marginBottom: 6,
  },

  stepperHeadLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },

  stepperStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },

  stepperLabel: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    color: T.text,
    letterSpacing: -0.1,
    flexShrink: 1,
  },

  stepperClear: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -8,
  },

  // Stepper -/+ buttons, recessed price display with invisible numeric field overlay, and pip preset chips.
  stepperPriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
    minHeight: 44,
  },

  stepperPriceWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: cardBorder,
    backgroundColor: insetCardBg,
  },

  stepperPriceMain: {
    color: T.text,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    letterSpacing: -0.1,
    textAlign: 'center',
  },

  stepperPriceHuge: {
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: TABULAR_NUMS,
  },

  stepperPriceEmpty: {
    color: T.textMuted,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Invisible touch overlay positioned over the formatted price so tapping the digits opens the numeric keypad directly.
  stepperHiddenInput: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0,
    color: 'transparent',
    fontSize: FONT_SIZE.nano,
  },

  stepperSquareBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: insetCardBg,
  },

  // Quick pip preset chip grid (+/- 10, 25, 50, 100 pips) below the price stepper.
  stepperChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 10,
  },

  stepperChip: {
    flexBasis: '22%',
    flexGrow: 1,
    minHeight: 44,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: insetCardBg,
  },

  stepperControlPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.96 }],
  },

  stepperChipText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    letterSpacing: 0.1,
  },

  stepperFootDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: subtleDivider,
    marginBottom: 8,
  },

  // Card footer telemetry rows (distance in ticks, estimated $ impact).
  stepperFootRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
  },

  stepperFootLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    color: T.textMuted,
  },

  stepperFootValue: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    color: T.textMuted,
  },

  stepperDistanceError: {
    color: T.trading.sell.primary,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    lineHeight: 16,
    marginTop: 4,
    marginBottom: 4,
  },

  // Footer validation alerts & broker execution disclaimer strip.
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 10,
  },

  disclaimerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: insetCardBg,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: cardBorder,
  },

  disclaimerIcon: {
    marginRight: 8,
  },

  disclaimer: {
    flex: 1,
    color: T.textMuted,
    fontSize: FONT_SIZE.xs,
    lineHeight: 17,
    fontWeight: FONT_WEIGHT.regular,
  },

  // Inline validation alert banner.
  validationText: {
    color: T.trading.sell.primary,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    lineHeight: 18,
    textAlign: 'left',
    backgroundColor: warningBg,
    borderWidth: 1,
    borderColor: warningBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    overflow: 'hidden',
  },

  // Sticky elevated bottom submit dock.
  submitDock: {
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: headerBg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: cardBorder,
  },

  modifyBtn: {
    minHeight: 50,
    paddingVertical: 13,
    paddingHorizontal: 16,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: T.trading.buy.primary,
  },

  modifyBtnDisabled: {
    backgroundColor: isDark ? '#272B33' : '#E2E8F0',
    borderWidth: 1,
    borderColor: cardBorder,
  },

  modifyText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.1,
  },

  modifyTextDisabled: {
    color: isDark ? 'rgba(255,255,255,0.40)' : 'rgba(15,23,42,0.40)',
  },
  });
};
