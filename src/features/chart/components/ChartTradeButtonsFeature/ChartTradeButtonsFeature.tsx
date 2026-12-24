// =============================================================================
// FILE: ChartTradeButtonsFeature.tsx
//
// The Buy / Sell bar of the chart (ChartTradeButtons). It shows, in one row:
// a red SELL tile with the live bid price, a lot box in the middle (down arrow, lot size, up
// arrow) and a blue BUY tile with the live ask price. A second "mt5-market" style shows two big
// buttons with "lots · price" text instead. Tapping SELL or BUY goes to the trade handler
// (useTradeHandler), which either opens the Order Ticket or sends a one-click market order. The
// lot box lets the user step the lot size, open a lot picker, or type a lot size. Used by the
// native Chart screen (under the chart) and by ChartWindowTradeRow (split windows). Main pieces,
// in order: constants and props, the price text with big last digits, the outer component (hides
// the bar for read-only logins and resets it on account / symbol change), and the inner component
// (prices, lot controls, trade handler, and the layout). Words used: bid / ask = sell / buy price;
// lot = trade size; quote = the current bid and ask; one-click trading = trade on a single tap
// without the Order Ticket.
// =============================================================================

// Imports: buttons, icons, React Native views and text input, session and preferences, Order
// Ticket preloading, lot and price helpers, styles, the trade handler and price checks.
import { FastPressable as Pressable } from '../../../../ui/components/FastPressable';
import React from 'react';
import {
  InputAccessoryView,
  Keyboard,
  Platform,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useActiveBrokerQuerySession } from '../../../../query/authenticatedQueryScope';
import { useInvestorReadOnlySession } from '../../../../hooks/useInvestorReadOnlySession';
import { resolveTradingLoginString } from '../../../../state/tradingLogin';
import { useUserPreferences } from '../../../../state/userPreferences';
import { preloadDeferredRouteModule } from '../../../../ui/components/DeferredRouteMount';
import { prefetchOrderTicketData } from '../../../../utils/navigationPrefetch';
import {
  formatTradeVolume,
  isValidTradeVolume,
  normalizeTradeVolume,
  sanitizeTradeVolumeDraft,
  type TradeVolumeBounds,
} from '../../../../utils/tradeVolume';
import type { TradeSide } from '../../../../domain/tradeSide';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from '../../../trade/orderTicketScreenPreload';
import { toExecutableQuoteInput, useExecutableQuote } from '../../../quotes/useExecutableQuote';
import { getChartTradeAction } from '../../chartTradeActions';
import {
  resolveChartTradeButtonDisplayQuote,
} from './quoteFallback';
import { splitFormattedChartTradePrice } from './pricePresentation';
import { formatBackendPrice } from '../../../../utils/backendPrice';
import { baseStyles, COMPACT_TRADE_FOOTER_ROW_HEIGHT, darkStyles, lightStyles, textBaseStyles } from './styles';
import { useTradeHandler, type TradeFeedback } from './useTradeHandler';
import {
  formatChartMarketClosedReason,
  resolveChartTradeMarketClosed,
  resolveChartTradeQuoteAvailability,
} from './tradeAvailability';
import { useMarketStatus } from '../../../../query/marketStatus';
import { resolveChartMarketSessionPolicy } from '../../../../market/chartMarketSessionPolicy';
import type { ChartTradeQueueEvent } from '../ChartTradeReceiptStack';

// How the lot picker opens: to choose a lot directly, or to add positive lot increments.
type FooterLotPickerMode = 'absolute' | 'increase';

// Extra touch area around the lot value.
const LOT_VALUE_HIT_SLOP = { top: 8, bottom: 8, left: 0, right: 0 } as const;

// Frame-rate (60Hz) commits on both Android and iOS for crisp live Bid/Ask execution buttons.
const TRADE_BUTTON_QUOTE_COMMIT_INTERVAL_MS = 16;

// Prices are always white on the colored tiles.
const TRADE_BUTTON_PRICE_TEXT_COLOR = '#FFFFFF';

// Id that links the lot text field to its "Apply" bar above the iPhone keyboard.
const IOS_LOT_INPUT_ACCESSORY_ID = 'chart-trade-lot-input-accessory';

// Module-level once-guards so split panes or remounts do not repeatedly trigger Order Ticket preloads.
let orderTicketRoutePreloaded = false;
let lastOrderTicketPrefetchKey = '';

// Props of the trade bar: symbol, digits, lot size and limits, result and receipt callbacks, order
// comment and SL / TP, lot editing callbacks and state, style, on / off switches, backup prices,
// chart window owner, colors, and invalid lot display.
type ChartTradeButtonsProps = {
  symbol: string;
  displayDecimals: number;
  lotSize: number;
  volumeBounds?: TradeVolumeBounds;
  onTradeResult?: (feedback: TradeFeedback) => void;
  onTradeQueueEvent?: (event: ChartTradeQueueEvent) => void;
  comment?: string;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  protectionDraftId?: string;
  pointSize?: number;

  // Lot box callbacks: edit by tapping the value, touch-down pre-focus prime, open the picker,
  // typing in place (draft text, end of typing, submit), and the step down / up buttons.
  onEditLot?: () => void;
  onPrepareLotEdit?: () => void;
  onOpenLotEditor?: (mode?: FooterLotPickerMode) => void;
  isLotEditing?: boolean;
  lotDraft?: string;
  lotInputRef?: React.RefObject<TextInput | null>;
  onLotDraftChange?: (text: string) => void;
  onLotDraftBlur?: () => void;
  onLotDraftEndEditing?: (event: any) => void;
  onLotDraftSubmit?: (event?: any) => void;
  onDecreaseLot?: () => void;
  onIncreaseLot?: () => void;
  variant?: 'compact' | 'mt5-market';

  /** Keep quotes and lot editing visible without offering market execution. */
  executionDisabled?: boolean;

  /** Confirmed market/trade-session closed for this symbol (from the chart host, when known). */
  isMarketClosed?: boolean;

  /** Human market-closed reason, including the next opening time when known. */
  marketClosedReason?: string;
  active?: boolean;

  // Last known prices from the chart, shown while the live price is not there yet.
  fallbackBid?: number | null;
  fallbackAsk?: number | null;
  isSymbolExecutionOwner?: () => boolean;

  /** Stable chart-window owner for asynchronous receipt placement. */
  chartWindowPaneId?: string;
  isDark: boolean;
  buyColor: string;
  sellColor: string;

  // MT5-style invalid manual lot: when true, show `invalidLotDisplay` flagged in
  // red and block BUY/SELL until the user enters a valid step/range.
  lotInvalid?: boolean;
  invalidLotDisplay?: string;
  compactPane?: boolean;
};

// Inner props: the same plus the key of the current account and symbol.
type ChartTradeButtonsSessionScopedProps = ChartTradeButtonsProps & {
  displayQuoteScopeKey: string;
  investorReadOnly: boolean;
};

// Red color for an invalid lot size.
const INVALID_LOT_COLOR = '#EF4444';

// Price text on a Buy / Sell tile, with the last two decimals drawn bigger (MT5 style). React.memo
// = skip redrawing when the props did not change.
const ChartTradeButtonPriceText = React.memo(function ChartTradeButtonPriceText({
  text,
  testID,
  compact = false,
}: {
  text: string;
  testID: string;
  compact?: boolean;
}) {
  // Split "1.08542" into "1.085" and "42".
  // No per-tick color animation. JS-thread color tweens on every bid/ask tick
  // made the horizontal BUY/SELL strip blink on iOS and Android.
  const priceParts = splitFormattedChartTradePrice(text);

  return (
    // One line of white text that shrinks to fit; smaller in narrow panes.
    // On Android, skip multi-pass binary-search adjustsFontSizeToFit on normal-length
    // live Bid/Ask prices (e.g. "3594.42", "1.08542") to eliminate per-tick StaticLayout jank.
    <Text
      style={[
        baseStyles.actionBtnPriceText,
        compact && baseStyles.actionBtnPriceTextCompact,
        {
          color: TRADE_BUTTON_PRICE_TEXT_COLOR,
          opacity: 1,
        },
      ]}
      numberOfLines={1}
      adjustsFontSizeToFit={Platform.OS === 'ios' || compact || text.length > 9}
      minimumFontScale={0.68}
      maxFontSizeMultiplier={1.25}
      testID={testID}
    >
      {priceParts.leading}

      {/* The big last digits, inside the same line. */}
      {priceParts.trailing ? (
        <Text
          style={[
            baseStyles.actionBtnPriceTrailingText,
            compact && baseStyles.actionBtnPriceTrailingTextCompact,
          ]}
        >
          {priceParts.trailing}
        </Text>
      ) : null}
    </Text>
  );
});

// Isolated, memoized center lot cell (persistent numeric editor / value button
// and committed visual overlay). Keeping this outside
// `ChartTradeButtonsSessionScoped` prevents 60 fps live bid/ask quote commits
// from re-rendering the focused lot TextInput while the user is typing.
type ChartTradeLotSlotContentProps = {
  isDark: boolean;
  isLotEditing: boolean;
  hasLotValueEditor: boolean;
  hasLotPicker: boolean;
  tradeControlsDisabled: boolean;
  lotDraft?: string;
  lotDisplayText: string;
  lotInvalid: boolean;
  volumeBounds?: TradeVolumeBounds;
  lotInputRef?: React.RefObject<TextInput | null>;
  pendingLotDraftRef?: React.MutableRefObject<string | null>;
  onEditLot?: () => void;
  onPrepareLotEdit?: () => void;
  onLiveInvalidChange?: (invalid: boolean) => void;
  handleLotCenterPress?: () => void;
  handleLotCenterLongPress?: () => void;
  onLotDraftChange?: (text: string) => void;
  onLotDraftBlur?: () => void;
  onLotDraftEndEditing?: (event: any) => void;
  onLotDraftSubmit?: (event?: any) => void;
  handleLotAccessoryApply: () => void;
};

const ChartTradeLotSlotContent = React.memo(function ChartTradeLotSlotContent({
  isDark,
  isLotEditing,
  hasLotValueEditor,
  hasLotPicker,
  tradeControlsDisabled,
  lotDraft,
  lotDisplayText,
  lotInvalid,
  volumeBounds,
  lotInputRef,
  pendingLotDraftRef,
  onEditLot,
  onPrepareLotEdit,
  onLiveInvalidChange,
  handleLotCenterPress,
  handleLotCenterLongPress,
  onLotDraftChange,
  onLotDraftBlur,
  onLotDraftEndEditing,
  onLotDraftSubmit,
  handleLotAccessoryApply,
}: ChartTradeLotSlotContentProps) {
  const themeStyles = isDark ? darkStyles : lightStyles;
  const keepPersistentAndroidInput =
    (Platform.OS === 'android' || Platform.OS === 'ios') && hasLotValueEditor;

  // Keep native typing draft and focused chrome local to this memoized cell (<0.5ms)
  // on both Android and iOS so opening, typing digits, and closing never trigger 40ms
  // re-renders of 23k-line ChartScreen mid-glide.
  const [localAndroidDraft, setLocalAndroidDraft] = React.useState<string | null>(null);
  const [localInputFocused, setLocalInputFocused] = React.useState(false);
  const localFocusStartedAtRef = React.useRef(0);
  const prevIsLotEditingRef = React.useRef(isLotEditing);
  const prevLotDisplayTextRef = React.useRef(lotDisplayText);
  const effectiveIsLotEditing = isLotEditing || localInputFocused;

  const setSyncedLocalDraft = React.useCallback(
    (nextDraft: string | null) => {
      if (pendingLotDraftRef) {
        pendingLotDraftRef.current = nextDraft;
      }
      setLocalAndroidDraft(nextDraft);
    },
    [pendingLotDraftRef],
  );

  // Clear local typing draft when it commits to the same displayed value (e.g. "0.3" -> "0.30",
  // empty "", or bare ".") so the formatted committed lot shows cleanly even when `lotDisplayText`
  // did not change externally.
  const clearRedundantLocalDraftOnCommit = React.useCallback(
    (submittedDraft?: string) => {
      const activeDraft =
        typeof submittedDraft === 'string' ? submittedDraft : pendingLotDraftRef?.current;
      if (activeDraft === null || activeDraft === undefined) {
        return;
      }
      const trimmed = activeDraft.trim();
      if (
        !trimmed ||
        !/\d/.test(trimmed) ||
        trimmed === lotDisplayText ||
        (isValidTradeVolume(trimmed, volumeBounds) &&
          formatTradeVolume(normalizeTradeVolume(trimmed, volumeBounds), volumeBounds) === lotDisplayText)
      ) {
        setSyncedLocalDraft(null);
      }
    },
    [lotDisplayText, pendingLotDraftRef, setSyncedLocalDraft, volumeBounds],
  );

  React.useEffect(() => {
    const endedEditing = prevIsLotEditingRef.current && !isLotEditing;
    const displayChangedExternally = prevLotDisplayTextRef.current !== lotDisplayText;
    prevIsLotEditingRef.current = isLotEditing;
    prevLotDisplayTextRef.current = lotDisplayText;

    // Clear the local typing draft when the committed display changes externally (picker,
    // chevron, trade sheet, Order Ticket — even while `isLotEditing` is true) or when editing
    // finishes (`true -> false`). Do NOT wipe a draft typed mid-open while `isLotEditing` is
    // still `false` before the keyboard settle commit runs.
    if (displayChangedExternally || endedEditing) {
      setSyncedLocalDraft(null);
    }
    if (endedEditing) {
      setLocalInputFocused(false);
    }
  }, [isLotEditing, lotDisplayText, setSyncedLocalDraft]);

  // Android safety guard: when the user drops the keyboard via hardware Back or Gboard's
  // hide chevron (with or without editing), Android can keep `EditText.isFocused() === true`
  // with an orphan blinking cursor. Blur cleanly on `keyboardDidHide` so the draft commits,
  // the cursor disappears, and the very next tap on the lot value reopens Gboard immediately.
  React.useEffect(() => {
    if (Platform.OS !== 'android' || !localInputFocused) {
      return undefined;
    }
    const sub = Keyboard.addListener('keyboardDidHide', () => {
      if (Date.now() - localFocusStartedAtRef.current < 120) {
        return;
      }
      const input = lotInputRef?.current as (TextInput & { isFocused?: () => boolean }) | null | undefined;
      if (input && typeof input.isFocused === 'function' && input.isFocused()) {
        input.blur();
      }
      setLocalInputFocused(false);
      clearRedundantLocalDraftOnCommit();
    });
    return () => sub.remove();
  }, [clearRedundantLocalDraftOnCommit, localInputFocused, lotInputRef]);

  const handleLotCenterTouchStart = React.useCallback(() => {
    if (tradeControlsDisabled) {
      return;
    }
    onPrepareLotEdit?.();
  }, [onPrepareLotEdit, tradeControlsDisabled]);

  const handleAndroidDraftChange = React.useCallback(
    (text: string) => {
      const sanitized = sanitizeTradeVolumeDraft(text);
      setSyncedLocalDraft(sanitized);
      onLotDraftChange?.(sanitized);
    },
    [onLotDraftChange, setSyncedLocalDraft],
  );

  const handleAndroidInputFocus = React.useCallback(() => {
    localFocusStartedAtRef.current = Date.now();
    setLocalInputFocused(true);
    onEditLot?.();
  }, [onEditLot]);

  const handleAndroidInputBlur = React.useCallback(() => {
    setLocalInputFocused(false);
    clearRedundantLocalDraftOnCommit();
    onLotDraftBlur?.();
  }, [clearRedundantLocalDraftOnCommit, onLotDraftBlur]);

  const handleAndroidInputSubmit = React.useCallback(
    (event?: any) => {
      setLocalInputFocused(false);
      clearRedundantLocalDraftOnCommit(event?.nativeEvent?.text);
      onLotDraftSubmit?.(event);
    },
    [clearRedundantLocalDraftOnCommit, onLotDraftSubmit],
  );

  const androidInputValue =
    localAndroidDraft !== null
      ? localAndroidDraft
      : effectiveIsLotEditing
        ? (lotDraft ?? lotDisplayText)
        : lotDisplayText;

  // MT5 live validation: immediately highlight invalid lots (out-of-range, off-step,
  // zero, etc.) in red on every keystroke while typing — not only after blur.
  // Keep an empty cleared field neutral while the user is about to type digits.
  const liveLotInvalid = React.useMemo(() => {
    if (effectiveIsLotEditing) {
      const trimmed = androidInputValue.trim();
      if (!trimmed) {
        return false;
      }
      return !isValidTradeVolume(trimmed, volumeBounds);
    }
    return lotInvalid;
  }, [androidInputValue, effectiveIsLotEditing, lotInvalid, volumeBounds]);

  React.useEffect(() => {
    onLiveInvalidChange?.(liveLotInvalid);
  }, [liveLotInvalid, onLiveInvalidChange]);

  const inputStyle = React.useMemo(
    () => [
      textBaseStyles.actionLotInput,
      themeStyles.actionLotInput,
      liveLotInvalid && { color: INVALID_LOT_COLOR },
    ],
    [liveLotInvalid, themeStyles.actionLotInput],
  );

  const androidInputStyle = React.useMemo(
    () => [
      textBaseStyles.actionLotInput,
      themeStyles.actionLotInput,
      liveLotInvalid && { color: INVALID_LOT_COLOR },
    ],
    [liveLotInvalid, themeStyles.actionLotInput],
  );

  return (
    <>
      {/* Box with a border; blue (or red when invalid) bottom line while typing; picker border color when a picker exists. */}
      <View
        style={[
          baseStyles.actionLotControl,
          themeStyles.actionLotControl,
          effectiveIsLotEditing &&
            (liveLotInvalid
              ? baseStyles.actionLotControlEditingInvalid
              : baseStyles.actionLotControlEditing),
          hasLotPicker && themeStyles.actionLotControlPicker,
        ]}
      >
        {/* Center lot value / inline numeric editor. On Android and iOS, keep the
            decimal-pad TextInput persistently mounted and directly tappable (no
            blocking overlay, no clunky selectTextOnFocus highlight box) so every
            tap lands on the native input at 0ms with MT5-style cursor placement,
            live red validation, and zero IME detachment on close. */}
        {keepPersistentAndroidInput ? (
          <View
            style={baseStyles.actionLotCenterSlot}
            onTouchStart={handleLotCenterTouchStart}
          >
            <View style={baseStyles.actionLotInputWrap}>
              <TextInput
                ref={lotInputRef}
                style={androidInputStyle}
                maxFontSizeMultiplier={1.25}
                value={androidInputValue}
                editable={!tradeControlsDisabled}
                onFocus={handleAndroidInputFocus}
                onChangeText={handleAndroidDraftChange}
                onBlur={handleAndroidInputBlur}
                onEndEditing={onLotDraftEndEditing}
                keyboardType="decimal-pad"
                keyboardAppearance={isDark ? 'dark' : 'light'}
                returnKeyType="done"
                blurOnSubmit={false}
                autoFocus={Platform.OS === 'ios' && isLotEditing}
                selectTextOnFocus={false}
                showSoftInputOnFocus
                caretHidden={false}
                cursorColor={Platform.OS === 'android' ? (isDark ? '#60A5FA' : '#2563EB') : undefined}
                selectionHandleColor={Platform.OS === 'android' ? 'transparent' : undefined}
                maxLength={12}
                underlineColorAndroid="transparent"
                importantForAutofill="no"
                autoComplete="off"
                autoCorrect={false}
                spellCheck={false}
                onSubmitEditing={handleAndroidInputSubmit}
                inputAccessoryViewID={Platform.OS === 'ios' ? IOS_LOT_INPUT_ACCESSORY_ID : undefined}
                accessibilityLabel="Edit lot"
                testID="chart-trade-lot-input"
                placeholder=""
              />
            </View>

            {/* iPhone & iPad: persistently register the native Apply accessory bar above the decimal pad so frame-0 focus attaches it immediately. */}
            {Platform.OS === 'ios' ? (
              <InputAccessoryView nativeID={IOS_LOT_INPUT_ACCESSORY_ID}>
                <View style={[baseStyles.actionLotKeyboardAccessory, themeStyles.actionLotKeyboardAccessory]}>
                  <Pressable
                    style={baseStyles.actionLotKeyboardAccessoryButton}
                    onPress={handleLotAccessoryApply}
                    accessibilityRole="button"
                    accessibilityLabel="Apply lot"
                    testID="chart-trade-lot-ios-apply-button"
                  >
                    <Text style={textBaseStyles.actionLotKeyboardAccessoryButtonText}>Apply</Text>
                  </Pressable>
                </View>
              </InputAccessoryView>
            ) : null}
          </View>
        ) : isLotEditing ? (
          <>
            <View style={baseStyles.actionLotInputWrap}>
              {/* Lot text field: decimal keyboard, selects all text and opens the keyboard at once. */}
              <TextInput
                ref={lotInputRef}
                style={inputStyle}
                maxFontSizeMultiplier={1.25}
                value={lotDraft}
                onChangeText={onLotDraftChange}
                onBlur={onLotDraftBlur}
                onEndEditing={onLotDraftEndEditing}
                keyboardType="decimal-pad"
                returnKeyType="done"
                selectTextOnFocus
                autoFocus
                showSoftInputOnFocus
                caretHidden={false}
                onSubmitEditing={onLotDraftSubmit}

                // On iPhone, link the field to the "Apply" bar below.
                inputAccessoryViewID={Platform.OS === 'ios' ? IOS_LOT_INPUT_ACCESSORY_ID : undefined}
                placeholder=""
              />
            </View>

            {/* iPhone only: a bar above the keyboard with an "Apply" button (the number keyboard has
                no Done key). */}
            {Platform.OS === 'ios' ? (
              <InputAccessoryView nativeID={IOS_LOT_INPUT_ACCESSORY_ID}>
                <View style={[baseStyles.actionLotKeyboardAccessory, themeStyles.actionLotKeyboardAccessory]}>
                  <Pressable
                    style={baseStyles.actionLotKeyboardAccessoryButton}
                    onPress={handleLotAccessoryApply}
                    accessibilityRole="button"
                    accessibilityLabel="Apply lot"
                    testID="chart-trade-lot-ios-apply-button"
                  >
                    <Text style={textBaseStyles.actionLotKeyboardAccessoryButtonText}>Apply</Text>
                  </Pressable>
                </View>
              </InputAccessoryView>
            ) : null}
          </>
        ) : (
          <Pressable
            style={baseStyles.actionLotPill}
            onPress={handleLotCenterPress}
            onLongPress={handleLotCenterLongPress}
            disabled={tradeControlsDisabled}
            accessibilityState={{ disabled: tradeControlsDisabled }}
            accessibilityLabel="Edit lot"
            testID="chart-trade-lot-value-button"
            hitSlop={LOT_VALUE_HIT_SLOP}
            activateOnPressIn
          >
            {/* Lot value text; red when the typed lot is invalid. */}
            <Text
              style={[
                textBaseStyles.actionLotValue,
                themeStyles.actionLotValue,
                lotInvalid && { color: INVALID_LOT_COLOR },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.25}
            >
              {lotDisplayText}
            </Text>
          </Pressable>
        )}
      </View>

      {/* When not typing (non-Android/iOS), draw the lot value again on top as a picture only (it
          ignores touches; the real button is underneath). On Android and iOS, the persistent
          TextInput stays visible permanently so opening/closing never mounts or unmounts Fabric views. */}
      {!keepPersistentAndroidInput && !isLotEditing ? (
        <View
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={baseStyles.actionLotCommittedOverlay}
        >
          {/* The lot value; red when invalid. */}
          <Text
            style={[
              textBaseStyles.actionLotValue,
              baseStyles.actionLotCommittedValue,
              themeStyles.actionLotValue,
              lotInvalid && { color: INVALID_LOT_COLOR },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={1.25}
          >
            {lotDisplayText}
          </Text>
        </View>
      ) : null}
    </>
  );
});

/**
 * The chart Buy / Sell bar (see the file note above). Buy/Sell buttons stay
 * visible even for read-only (investor) logins — tapping Buy or Sell triggers
 * the "User Password Required" popup instead of hiding the footer. Rebuilds
 * fresh when the broker account or symbol changes so stale prices never show.
 */
export const ChartTradeButtons = React.memo(function ChartTradeButtons(
  props: ChartTradeButtonsProps,
) {
  // Current broker session and read-only investor status (kept subscribed so
  // session transitions between investor and user passwords refresh cleanly).
  const activeSession = useActiveBrokerQuerySession();
  const investorReadOnly = useInvestorReadOnlySession();

  // Key made of the account session, investor mode, and the symbol.
  const displayQuoteScopeKey =
    `${activeSession?.cacheNamespace ?? ''}:${investorReadOnly ? 'inv' : 'usr'}:${props.symbol.trim().toUpperCase()}`;

  return (
    // A new key (other account or symbol) makes React build a fresh inner bar.
    <ChartTradeButtonsSessionScoped
      key={displayQuoteScopeKey}
      {...props}
      displayQuoteScopeKey={displayQuoteScopeKey}
      investorReadOnly={investorReadOnly}
    />
  );
});

// The real trade bar for one account and symbol.
const ChartTradeButtonsSessionScoped = React.memo(function ChartTradeButtonsSessionScoped({
  symbol,
  displayDecimals,
  lotSize,
  volumeBounds,
  onTradeResult,
  onTradeQueueEvent,
  comment,
  stopLossPrice,
  takeProfitPrice,
  protectionDraftId,
  pointSize,
  onEditLot,
  onPrepareLotEdit,
  onOpenLotEditor,
  isLotEditing = false,
  lotDraft,
  lotInputRef,
  onLotDraftChange,
  onLotDraftBlur,
  onLotDraftEndEditing,
  onLotDraftSubmit,
  variant = 'compact',
  executionDisabled = false,
  isMarketClosed: hostIsMarketClosed = false,
  marketClosedReason: hostMarketClosedReason,
  active = true,
  fallbackBid = null,
  fallbackAsk = null,
  isSymbolExecutionOwner,
  chartWindowPaneId,
  isDark,
  buyColor,
  sellColor,
  lotInvalid = false,
  invalidLotDisplay = '',

  // The parent may ask for the narrow layout.
  compactPane: requestedCompactPane = false,
  displayQuoteScopeKey,
  investorReadOnly,
}: ChartTradeButtonsSessionScopedProps) {
  // Screen width and the user's text size setting.
  const { width: windowWidth, fontScale } = useWindowDimensions();

  // Measured width of this bar (null until measured). useState = a value the screen remembers;
  // changing it redraws the screen.
  const [controlWidth, setControlWidth] = React.useState<number | null>(null);

  // Derive compact mode and center lot slot width continuously from the measured container width
  // and font scale so BUY/SELL price tiles stay balanced across all viewport and split-pane widths.
  const effectiveFontScale = Math.min(Math.max(1, fontScale), 1.35);
  const effectiveControlWidth = controlWidth ?? windowWidth;
  const minFullRowWidth = Math.round(336 * Math.min(effectiveFontScale, 1.2));
  const compactPane = requestedCompactPane || effectiveControlWidth < minFullRowWidth;
  const proportionalLotSlotWidth = !compactPane
    ? Math.round(Math.min(172, Math.max(108, effectiveControlWidth * 0.36)))
    : null;

  // Make the row taller when the user picked a bigger text size.
  const footerRowHeight = Math.ceil(COMPACT_TRADE_FOOTER_ROW_HEIGHT * effectiveFontScale);

  // Last good bid / ask shown, with the account and symbol key it belongs to. useRef = a box that
  // keeps a value between redraws without causing a redraw.
  const retainedDisplayQuoteRef = React.useRef<{
    scopeKey: string;
    bid: number;
    ask: number;
  } | null>(null);

  // Live price for the symbol, plus a function that reads the very latest price at tap time.
  // This shared hook adds the one-second freshness clock and feed-health
  // subscription that a quote-only render path cannot provide. The controls
  // therefore repaint into a disabled state even when ticks simply stop.
  const {
    quote: liveQuote,
    getCurrentExecutableQuoteState,
  } = useExecutableQuote(symbol, active, TRADE_BUTTON_QUOTE_COMMIT_INTERVAL_MS);

  // Not logged in (public demo), and whether one-click trading is on.
  const isPublicDemoTradePrompt = useUserPreferences((state) => !state.isLoggedIn);
  const oneClickAccepted = useUserPreferences(
    (state) => state.oneClickAccepted && state.oneClickDisclaimerAccepted,
  );

  // With one-click trading OFF, a tap opens the Order Ticket. Load that screen's code and data in
  // advance so it opens fast. useEffect = runs after the screen is drawn and again when the listed
  // values change.
  React.useEffect(() => {
    // Bar not active, or one-click is on (no Order Ticket needed): skip.
    if (!active || oneClickAccepted) return;
    if (!orderTicketRoutePreloaded) {
      orderTicketRoutePreloaded = true;
      preloadDeferredRouteModule(
        ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
        loadOrderTicketScreenRoute,
      );
    }

    const loginString = resolveTradingLoginString();
    const prefetchKey = `${loginString}:${symbol}`;
    if (lastOrderTicketPrefetchKey !== prefetchKey) {
      lastOrderTicketPrefetchKey = prefetchKey;
      prefetchOrderTicketData(loginString, symbol);
    }
  }, [active, oneClickAccepted, symbol]);

  // May we trade with the price of this redraw? Used to enable or disable the buttons.
  const quoteActionAvailability = resolveChartTradeQuoteAvailability({
    quote: toExecutableQuoteInput(liveQuote),
    isPublicDemoTradePrompt,
  });

  // The same check, but with the very latest price, run at tap time. useCallback = keeps the same
  // function between redraws so children do not redraw for nothing.
  const getCurrentQuoteActionAvailability = React.useCallback(() => {
    const current = getCurrentExecutableQuoteState();

    return resolveChartTradeQuoteAvailability({
      quote: toExecutableQuoteInput(current.quote),
      isPublicDemoTradePrompt,
    });
  }, [getCurrentExecutableQuoteState, isPublicDemoTradePrompt]);

  // Confirmed market-closed state for this symbol: the chart host may pass it
  // directly, and the per-symbol market-status query (shared cache with the
  // chart host) covers hosts that only forward `executionDisabled`. A quote
  // whose market state literally says closed counts too; unknown evidence
  // fails open.
  const { data: symbolMarketStatus } = useMarketStatus(symbol, active, active);
  const symbolMarketSessionPolicy = React.useMemo(
    () => resolveChartMarketSessionPolicy(symbolMarketStatus),
    [symbolMarketStatus],
  );
  const quoteMarketStateSaysClosed = /closed/i.test(String(liveQuote?.marketState ?? ''));
  const effectiveMarketClosed = resolveChartTradeMarketClosed({
    isChartMarketClosed:
      hostIsMarketClosed || quoteMarketStateSaysClosed,
    tradeOpen: symbolMarketSessionPolicy.tradeOpen,
  }) || symbolMarketSessionPolicy.quotePhase === 'closed';
  const effectiveMarketClosedReason =
    hostMarketClosedReason ||
    formatChartMarketClosedReason(symbol, symbolMarketSessionPolicy.sessionOpen);

  // Prices to show: live, or the chart's last known prices.
  // Must pass a single options object — positional args crash when liveQuote is
  // null/undefined (destructure of undefined) and tripped the trading ErrorBoundary after OTA.
  const resolvedDisplayQuote = resolveChartTradeButtonDisplayQuote({
    liveBid: liveQuote?.bid,
    liveAsk: liveQuote?.ask,
    fallbackBid,
    fallbackAsk,
  });

  const resolvedDisplayBid = Number(resolvedDisplayQuote?.bid);
  const resolvedDisplayAsk = Number(resolvedDisplayQuote?.ask);
  const hasValidResolvedDisplayPair =
    Number.isFinite(resolvedDisplayBid) &&
    resolvedDisplayBid > 0 &&
    Number.isFinite(resolvedDisplayAsk) &&
    resolvedDisplayAsk > 0;

  // Both prices are real: commit them to the retained ref after render (StrictMode/concurrent-safe).
  React.useLayoutEffect(() => {
    if (!hasValidResolvedDisplayPair) return;
    const prev = retainedDisplayQuoteRef.current;
    if (
      prev &&
      prev.scopeKey === displayQuoteScopeKey &&
      prev.bid === resolvedDisplayBid &&
      prev.ask === resolvedDisplayAsk
    ) {
      return;
    }
    retainedDisplayQuoteRef.current = {
      scopeKey: displayQuoteScopeKey,
      bid: resolvedDisplayBid,
      ask: resolvedDisplayAsk,
    };
  }, [displayQuoteScopeKey, hasValidResolvedDisplayPair, resolvedDisplayAsk, resolvedDisplayBid]);

  // Use the remembered prices only if they belong to the current account and symbol.
  const retainedDisplayQuote =
    retainedDisplayQuoteRef.current?.scopeKey === displayQuoteScopeKey
      ? retainedDisplayQuoteRef.current
      : null;

  // Final prices on the tiles: current ones, else the remembered ones, else 0.
  // Visual continuity only: route blur clears the live execution quote, but
  // the retained footer keeps its last numeric Bid/Ask instead of flashing
  // placeholders. Trade authorization still uses the current executable quote.
  const displayBid =
    Number.isFinite(resolvedDisplayBid) && resolvedDisplayBid > 0
      ? resolvedDisplayBid
      : retainedDisplayQuote?.bid ?? 0;

  const displayAsk =
    Number.isFinite(resolvedDisplayAsk) && resolvedDisplayAsk > 0
      ? resolvedDisplayAsk
      : retainedDisplayQuote?.ask ?? 0;

  // Price texts; "---" when there is no price at all.
  const hasDisplayBid = Number.isFinite(displayBid) && displayBid > 0;
  const hasDisplayAsk = Number.isFinite(displayAsk) && displayAsk > 0;
  const formattedBid = hasDisplayBid ? formatBackendPrice(displayBid, '---', displayDecimals) : '---';
  const formattedAsk = hasDisplayAsk ? formatBackendPrice(displayAsk, '---', displayDecimals) : '---';

  // Lot text. An invalid typed lot is shown as the user typed it (in red, below).
  const formattedLotSize = formatTradeVolume(lotSize, volumeBounds);
  const lotDisplayText = lotInvalid && invalidLotDisplay ? invalidLotDisplay : formattedLotSize;

  // Which lot actions the parent supports: edit the value, open the picker.
  const hasLotValueEditor = typeof onEditLot === 'function';
  const lotEditorAction = hasLotValueEditor ? onEditLot : undefined;
  const lotPickerAction = typeof onOpenLotEditor === 'function' ? onOpenLotEditor : undefined;

  // Tap on the lot value: edit it, or open the picker to type a value. A long press opens the
  // picker. Memoized so 60 fps bid/ask ticks do not re-render ChartTradeLotSlotContent.
  const handleLotCenterFallbackPicker = React.useMemo(
    () => (lotPickerAction ? () => lotPickerAction('absolute') : undefined),
    [lotPickerAction],
  );
  const handleLotCenterPress = lotEditorAction ?? (lotPickerAction ? () => lotPickerAction('absolute') : undefined);
  const memoizedLotCenterPress = lotEditorAction ?? handleLotCenterFallbackPicker;
  const handleLotCenterLongPress = handleLotCenterFallbackPicker;
  void handleLotCenterPress;

  // Latest uncommitted native footer lot draft typed in `ChartTradeLotSlotContent`, so an
  // immediate Buy/Sell press commits and executes the typed lot (e.g. 0.05) instead of stale 0.01.
  const pendingLotDraftRef = React.useRef<string | null>(null);

  // "Apply" on the iPhone keyboard bar: submit the typed lot.
  const handleLotAccessoryApply = React.useCallback(() => {
    const activeDraft =
      pendingLotDraftRef.current !== null
        ? pendingLotDraftRef.current
        : (isLotEditing && typeof lotDraft === 'string' ? lotDraft : null);
    if (activeDraft !== null) {
      onLotDraftSubmit?.({ nativeEvent: { text: activeDraft } });
      return;
    }
    onLotDraftSubmit?.();
  }, [isLotEditing, lotDraft, onLotDraftSubmit]);

  // The trade handler: what happens on a Buy / Sell tap, and the busy / disabled flags.
  const {
    handleTrade: dispatchTrade,
    isChartTradeActionBusy,
    isChartTradeActionVisuallyLocked,
    chartTradeActionDisabled,
    isCurrentChartSymbol,
  } = useTradeHandler({
    symbol,
    variant,
    executionDisabled,
    isMarketClosed: effectiveMarketClosed,
    marketClosedReason: effectiveMarketClosedReason,
    comment,
    stopLossPrice,
    takeProfitPrice,
    protectionDraftId,
    pointSize,
    lotSize,
    quoteActionAllowed: quoteActionAvailability.allowed,
    getCurrentQuoteActionAvailability,
    isSymbolExecutionOwner,
    chartWindowPaneId,
    onTradeResult,
    onTradeQueueEvent,
  });

  const handleTrade = React.useCallback(
    (side: TradeSide) => {
      const activeDraft = pendingLotDraftRef.current;
      if (activeDraft !== null) {
        const trimmed = activeDraft.trim();
        if (trimmed) {
          if (!isValidTradeVolume(trimmed, volumeBounds)) {
            onLotDraftSubmit?.({ nativeEvent: { text: trimmed } });
            return;
          }
          const normalized = normalizeTradeVolume(trimmed, volumeBounds);
          pendingLotDraftRef.current = null;
          useUserPreferences.getState().setTradeVolume(normalized);
          onLotDraftSubmit?.({ nativeEvent: { text: trimmed } });
          dispatchTrade(side, normalized);
          return;
        }
        pendingLotDraftRef.current = null;
        onLotDraftSubmit?.();
      }
      dispatchTrade(side);
    },
    [dispatchTrade, onLotDraftSubmit, volumeBounds],
  );

  // The lot box is disabled only when the bar is not for the current chart symbol.
  // Lot chrome only cares about identity + invalid draft — not quote integrity.
  const tradeControlsDisabled = !isCurrentChartSymbol;

  // Track live invalid state from the isolated lot cell (only flips on valid <-> invalid
  // transitions, zero re-renders during normal valid typing) so BUY/SELL reflect MT5
  // invalid-lot dimming in real time while typing.
  const [liveDraftLotInvalid, setLiveDraftLotInvalid] = React.useState(lotInvalid);
  const handleLiveLotInvalidChange = React.useCallback((nextInvalid: boolean) => {
    setLiveDraftLotInvalid((current) => (current === nextInvalid ? current : nextInvalid));
  }, []);
  const effectiveLotInvalid = lotInvalid || liveDraftLotInvalid;

  // Buy / Sell are blocked when the handler says so (wrong symbol, no tradable price) or the lot
  // size is invalid.
  // The helper includes both selected-symbol identity and executable quote
  // freshness. The press handler still rechecks to close the render-to-tap race.
  const tradeBlocked = chartTradeActionDisabled || lotInvalid;
  // In investor read-only mode, keep Buy / Sell visible and tappable so tapping
  // them always opens the "User Password Required" popup. The same applies
  // when the market is closed: the tiles stay dimmed (visually disabled) but
  // remain tappable so the handler can show the clear Market Closed reason
  // instead of silently swallowing the tap — no order is ever fired. The
  // typeof guard keeps this expression safe when a retained press callback
  // is evaluated without the market-closed value in scope.
  const tradeButtonDisabled = investorReadOnly ? !isCurrentChartSymbol : tradeBlocked && !(typeof effectiveMarketClosed !== 'undefined' && effectiveMarketClosed) || !isCurrentChartSymbol;
  const tradeButtonVisuallyDisabled = tradeButtonDisabled || effectiveMarketClosed || liveDraftLotInvalid;

  // Light or dark colors, and the labels / test ids for each side.
  const themeStyles = isDark ? darkStyles : lightStyles;
  const sellAction = getChartTradeAction('sell');
  const buyAction = getChartTradeAction('buy');

  // Tile colors stay fixed (sell red, buy blue); they never change with the price.
  // Keep each side visually stable while quote values update: Sell is always
  // red and Buy is always blue.
  const sellTileColor = sellColor;
  const buyTileColor = buyColor;

  // A side is "busy" while its order is on its way; the tile then gets a light border.
  // Keep labels, prices and touch targets stable during direct market dispatch.
  // Each accepted tap has its own receipt rather than a blocking busy state.
  const sellActionBusy = isChartTradeActionBusy('sell');
  const buyActionBusy = isChartTradeActionBusy('buy');
  const sellBusy = sellActionBusy || isChartTradeActionVisuallyLocked('sell');
  const buyBusy = buyActionBusy || isChartTradeActionVisuallyLocked('buy');

  // Stable press, layout, accessibility, and style objects so 60Hz quote ticks do not churn allocations
  // or defeat memoized child leaves.
  const handleSellPress = React.useCallback(() => {
    handleTrade('sell');
  }, [handleTrade]);

  const handleBuyPress = React.useCallback(() => {
    handleTrade('buy');
  }, [handleTrade]);

  const handleRowLayout = React.useCallback((event: any) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) setControlWidth((current) => (current === nextWidth ? current : nextWidth));
  }, []);

  const sellAccessibilityState = React.useMemo(
    () => ({ disabled: tradeButtonDisabled, busy: sellActionBusy }),
    [sellActionBusy, tradeButtonDisabled],
  );
  const buyAccessibilityState = React.useMemo(
    () => ({ disabled: tradeButtonDisabled, busy: buyActionBusy }),
    [buyActionBusy, tradeButtonDisabled],
  );
  const sellActionBtnStyle = React.useMemo(
    () => [
      baseStyles.actionBtn,
      {
        backgroundColor: sellTileColor,
        borderWidth: 2,
        borderColor: sellBusy ? 'rgba(255,255,255,0.55)' : 'transparent',
        shadowColor: sellTileColor,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: isDark ? 0 : 0.05,
        shadowRadius: 8,
        elevation: 0,
      },
      effectiveLotInvalid && baseStyles.actionBtnLotInvalid,
      tradeButtonVisuallyDisabled && baseStyles.chartTradeActionButtonDisabled,
    ],
    [effectiveLotInvalid, isDark, sellBusy, sellTileColor, tradeButtonVisuallyDisabled],
  );
  const buyActionBtnStyle = React.useMemo(
    () => [
      baseStyles.actionBtn,
      {
        backgroundColor: buyTileColor,
        borderWidth: 2,
        borderColor: buyBusy ? 'rgba(255,255,255,0.55)' : 'transparent',
        shadowColor: buyTileColor,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: isDark ? 0 : 0.05,
        shadowRadius: 8,
        elevation: 0,
      },
      effectiveLotInvalid && baseStyles.actionBtnLotInvalid,
      tradeButtonVisuallyDisabled && baseStyles.chartTradeActionButtonDisabled,
    ],
    [buyBusy, buyTileColor, effectiveLotInvalid, isDark, tradeButtonVisuallyDisabled],
  );

  // The "mt5-market" style: two big buttons side by side, each with the side name and "lots ·
  // price" text.
  if (variant === 'mt5-market') {
    return (
      <View style={baseStyles.chartTradeMarketActionRow}>
        {/* Big SELL button. Disabled when trading is blocked. Reacts on the very first touch. */}
        <Pressable
          style={[
            baseStyles.chartTradeMarketActionButton,
            { backgroundColor: sellColor },
            sellBusy && baseStyles.chartTradeMarketActionButtonBusy,
            tradeButtonVisuallyDisabled && baseStyles.chartTradeActionButtonDisabled,
          ]}
          disabled={tradeButtonDisabled}
          accessibilityState={{ disabled: tradeButtonDisabled, busy: isChartTradeActionBusy('sell') }}
          onPress={tradeButtonDisabled ? undefined : () => handleTrade('sell')}
          activateOnPressIn={Platform.OS !== 'ios'}
          activateOnTouchStart={Platform.OS !== 'ios'}
          unstable_pressDelay={0}
          latencyLabel="chart.trade.sell.market"
          accessibilityRole="button"
          accessibilityLabel={sellAction.marketAccessibilityLabel}
          testID={sellAction.marketTestID}
        >
          {/* Side name, then "lot size Lots · bid price". */}
          <Text style={baseStyles.chartTradeMarketActionTitle} maxFontSizeMultiplier={1.25}>{sellAction.marketLabel}</Text>
          <Text style={baseStyles.chartTradeMarketActionMeta} maxFontSizeMultiplier={1.25} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {lotDisplayText} Lots · {formattedBid}
          </Text>
        </Pressable>

        {/* Big BUY button, same rules as SELL. */}
        <Pressable
          style={[
            baseStyles.chartTradeMarketActionButton,
            { backgroundColor: buyColor },
            buyBusy && baseStyles.chartTradeMarketActionButtonBusy,
            tradeButtonVisuallyDisabled && baseStyles.chartTradeActionButtonDisabled,
          ]}
          disabled={tradeButtonDisabled}
          accessibilityState={{ disabled: tradeButtonDisabled, busy: isChartTradeActionBusy('buy') }}
          onPress={tradeButtonDisabled ? undefined : () => handleTrade('buy')}
          activateOnPressIn={Platform.OS !== 'ios'}
          activateOnTouchStart={Platform.OS !== 'ios'}
          unstable_pressDelay={0}
          latencyLabel="chart.trade.buy.market"
          accessibilityRole="button"
          accessibilityLabel={buyAction.marketAccessibilityLabel}
          testID={buyAction.marketTestID}
        >
          {/* Side name, then "lot size Lots · ask price". */}
          <Text style={baseStyles.chartTradeMarketActionTitle} maxFontSizeMultiplier={1.25}>{buyAction.marketLabel}</Text>
          <Text style={baseStyles.chartTradeMarketActionMeta} maxFontSizeMultiplier={1.25} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {lotDisplayText} Lots · {formattedAsk}
          </Text>
        </Pressable>
      </View>
    );
  }

  // The normal style: one row with the SELL tile, the lot box and the BUY tile.
  return (
    <View
      style={[baseStyles.tradeControlsRow, themeStyles.tradeControlsRow, { minHeight: footerRowHeight }]}

      // Measure the row width, so a narrow pane can switch to the compact layout.
      onLayout={handleRowLayout}
    >
      {/* SELL tile slot. */}
      <View style={[baseStyles.actionButtonSlot, { backgroundColor: sellTileColor, height: footerRowHeight }]}>
        {/* SELL button: red tile; light border while busy; dimmed when the lot is invalid or
            trading is blocked. Reacts on the very first touch with no delay. */}
        <Pressable
          style={sellActionBtnStyle}
          disabled={tradeButtonDisabled}
          accessibilityState={sellAccessibilityState}
          onPress={tradeButtonDisabled ? undefined : handleSellPress}
          activateOnPressIn
          activateOnTouchStart
          unstable_pressDelay={0}

          // Name used when the app measures how fast taps react.
          latencyLabel="chart.trade.sell"
          accessibilityRole="button"
          accessibilityLabel={sellAction.accessibilityLabel}
          testID={sellAction.testID}
        >
          {/* Small "SELL" label in the corner, then the bid price. */}
          <View style={baseStyles.actionBtnHeader}>
            <Text style={baseStyles.actionBtnLabelTitle} maxFontSizeMultiplier={1.25}>{sellAction.displayLabel}</Text>
          </View>
          <ChartTradeButtonPriceText text={formattedBid} testID="chart-trade-sell-price-text" compact={compactPane} />
        </Pressable>
      </View>

      {/* Lot box slot in the middle (compact in narrow panes, continuously proportioned from container width otherwise). Memoized so 60 fps quote ticks never re-render the focused TextInput. */}
      <View
        style={[
          baseStyles.actionLotSlot,
          compactPane && baseStyles.actionLotSlotCompact,
          proportionalLotSlotWidth !== null && {
            width: proportionalLotSlotWidth,
            minWidth: proportionalLotSlotWidth,
            maxWidth: proportionalLotSlotWidth,
          },
          themeStyles.actionLotSlot,
          { height: footerRowHeight },
        ]}
      >
        <ChartTradeLotSlotContent
          isDark={isDark}
          isLotEditing={isLotEditing}
          hasLotValueEditor={hasLotValueEditor}
          hasLotPicker={typeof lotPickerAction === 'function'}
          tradeControlsDisabled={tradeControlsDisabled}
          lotDraft={lotDraft}
          lotDisplayText={lotDisplayText}
          lotInvalid={lotInvalid}
          volumeBounds={volumeBounds}
          lotInputRef={lotInputRef}
          pendingLotDraftRef={pendingLotDraftRef}
          onEditLot={onEditLot}
          onPrepareLotEdit={onPrepareLotEdit}
          onLiveInvalidChange={handleLiveLotInvalidChange}
          handleLotCenterPress={memoizedLotCenterPress}
          handleLotCenterLongPress={handleLotCenterLongPress}
          onLotDraftChange={onLotDraftChange}
          onLotDraftBlur={onLotDraftBlur}
          onLotDraftEndEditing={onLotDraftEndEditing}
          onLotDraftSubmit={onLotDraftSubmit}
          handleLotAccessoryApply={handleLotAccessoryApply}
        />
      </View>

      {/* BUY tile slot. */}
      <View style={[baseStyles.actionButtonSlot, { backgroundColor: buyTileColor, height: footerRowHeight }]}>
        {/* BUY button: blue tile, same rules as SELL. */}
        <Pressable
          style={buyActionBtnStyle}
          disabled={tradeButtonDisabled}
          accessibilityState={buyAccessibilityState}
          onPress={tradeButtonDisabled ? undefined : handleBuyPress}
          activateOnPressIn
          activateOnTouchStart
          unstable_pressDelay={0}
          latencyLabel="chart.trade.buy"
          accessibilityRole="button"
          accessibilityLabel={buyAction.accessibilityLabel}
          testID={buyAction.testID}
        >
          {/* Small "BUY" label in the corner, then the ask price. */}
          <View style={baseStyles.actionBtnHeader}>
            <Text style={baseStyles.actionBtnLabelTitle} maxFontSizeMultiplier={1.25}>{buyAction.displayLabel}</Text>
          </View>
          <ChartTradeButtonPriceText text={formattedAsk} testID="chart-trade-buy-price-text" compact={compactPane} />
        </Pressable>
      </View>
    </View>
  );
});
