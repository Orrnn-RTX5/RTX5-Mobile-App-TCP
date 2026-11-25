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
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import {
  InputAccessoryView,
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
import { formatTradeVolume, sanitizeTradeVolumeDraft, type TradeVolumeBounds } from '../../../../utils/tradeVolume';
import type { TradeSide } from '../../../../domain/tradeSide';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from '../../../trade/orderTicketScreenPreload';
import { toExecutableQuoteInput, useExecutableQuote } from '../../../quotes/useExecutableQuote';
import { getChartTradeAction } from '../../chartTradeActions';
import {
  resolveFooterLotChevronPressBehavior,
  resolveFooterLotChevronState,
} from '../../chartTradeInteractionUtils';
import {
  resolveChartTradeButtonDisplayQuote,
} from './quoteFallback';
import { splitFormattedChartTradePrice } from './pricePresentation';
import { formatBackendPrice } from '../../../../utils/backendPrice';
import { baseStyles, COMPACT_TRADE_FOOTER_ROW_HEIGHT, darkStyles, lightStyles, textBaseStyles } from './styles';
import { useTradeHandler, type TradeFeedback } from './useTradeHandler';
import { resolveChartTradeQuoteAvailability } from './tradeAvailability';
import type { ChartTradeQueueEvent } from '../ChartTradeReceiptStack';

// How the lot picker opens: to type a value, or to pick a bigger or smaller one.
type FooterLotPickerMode = 'absolute' | 'increase' | 'decrease';

// Extra touch area around the lot arrows and around the lot value.
const LOT_ADJUST_HIT_SLOP = { top: 8, bottom: 8, left: 6, right: 6 } as const;
const LOT_VALUE_HIT_SLOP = { top: 8, bottom: 8, left: 0, right: 0 } as const;

// Move the lot arrows a little toward the middle on wide screens.
const LOT_CHEVRON_INWARD_MARGIN = 20;

// Frame-rate commits on Android; ~12.5Hz on iOS to prevent 60Hz CoreText re-layout during chart pan/zoom.
const TRADE_BUTTON_QUOTE_COMMIT_INTERVAL_MS = Platform.OS === 'ios' ? 80 : 16;

// Prices are always white on the colored tiles.
const TRADE_BUTTON_PRICE_TEXT_COLOR = '#FFFFFF';

// Id that links the lot text field to its "Apply" bar above the iPhone keyboard.
const IOS_LOT_INPUT_ACCESSORY_ID = 'chart-trade-lot-input-accessory';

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

  // Lot box callbacks: edit by tapping the value, open the picker, typing in place (draft text,
  // end of typing, submit), and the step down / up buttons.
  onEditLot?: () => void;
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
      adjustsFontSizeToFit={Platform.OS !== 'ios' || text.length > 7}
      testID={testID}
    >
      {priceParts.leading}

      {/* The big last digits, inside the same line. */}
      {priceParts.trailing ? (
        <Text style={baseStyles.actionBtnPriceTrailingText}>
          {priceParts.trailing}
        </Text>
      ) : null}
    </Text>
  );
});

// Isolated, memoized center lot cell (down arrow, persistent numeric editor /
// value button, up arrow, and committed visual overlay). Keeping this outside
// `ChartTradeButtonsSessionScoped` prevents 60 fps live bid/ask quote commits
// from re-rendering the focused lot TextInput while the user is typing.
type ChartTradeLotSlotContentProps = {
  isDark: boolean;
  compactPane: boolean;
  isLotEditing: boolean;
  hasLotValueEditor: boolean;
  hasLotPicker: boolean;
  canUseDecreaseLotControl: boolean;
  canUseIncreaseLotControl: boolean;
  tradeControlsDisabled: boolean;
  lotDraft?: string;
  lotDisplayText: string;
  lotInvalid: boolean;
  lotInputRef?: React.RefObject<TextInput | null>;
  onEditLot?: () => void;
  handleLotCenterPress?: () => void;
  handleLotCenterLongPress?: () => void;
  handleDecreaseLotPress?: () => void;
  handleIncreaseLotPress?: () => void;
  onLotDraftChange?: (text: string) => void;
  onLotDraftBlur?: () => void;
  onLotDraftEndEditing?: (event: any) => void;
  onLotDraftSubmit?: (event?: any) => void;
  handleLotAccessoryApply: () => void;
};

const ChartTradeLotSlotContent = React.memo(function ChartTradeLotSlotContent({
  isDark,
  compactPane,
  isLotEditing,
  hasLotValueEditor,
  hasLotPicker,
  canUseDecreaseLotControl,
  canUseIncreaseLotControl,
  tradeControlsDisabled,
  lotDraft,
  lotDisplayText,
  lotInvalid,
  lotInputRef,
  onEditLot,
  handleLotCenterPress,
  handleLotCenterLongPress,
  handleDecreaseLotPress,
  handleIncreaseLotPress,
  onLotDraftChange,
  onLotDraftBlur,
  onLotDraftEndEditing,
  onLotDraftSubmit,
  handleLotAccessoryApply,
}: ChartTradeLotSlotContentProps) {
  const themeStyles = isDark ? darkStyles : lightStyles;
  const keepPersistentAndroidInput =
    (Platform.OS === 'android' || Platform.OS === 'ios') && hasLotValueEditor;

  // Keep native typing draft local to this memoized cell (<0.5ms per keystroke)
  // on both Android and iOS so typing digits never triggers 42ms re-renders of
  // 19k-line ChartScreen that would spill into the close glide when Done/Apply/Chart is tapped.
  const [localAndroidDraft, setLocalAndroidDraft] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isLotEditing) {
      setLocalAndroidDraft(null);
    }
  }, [isLotEditing, lotDisplayText]);

  const handleAndroidDraftChange = React.useCallback(
    (text: string) => {
      const sanitized = sanitizeTradeVolumeDraft(text);
      setLocalAndroidDraft(sanitized);
      onLotDraftChange?.(sanitized);
    },
    [onLotDraftChange],
  );

  const androidInputValue =
    localAndroidDraft !== null
      ? localAndroidDraft
      : isLotEditing
        ? (lotDraft ?? lotDisplayText)
        : lotDisplayText;

  const inputStyle = React.useMemo(
    () => [textBaseStyles.actionLotInput, themeStyles.actionLotInput],
    [themeStyles.actionLotInput],
  );

  const androidInputStyle = React.useMemo(
    () => [
      textBaseStyles.actionLotInput,
      themeStyles.actionLotInput,
      lotInvalid && !isLotEditing && { color: INVALID_LOT_COLOR },
    ],
    [isLotEditing, lotInvalid, themeStyles.actionLotInput],
  );

  return (
    <>
      {/* Box with a border; blue bottom line while typing; picker border color when a picker exists. */}
      <View
        style={[
          baseStyles.actionLotControl,
          themeStyles.actionLotControl,
          isLotEditing && baseStyles.actionLotControlEditing,
          hasLotPicker && themeStyles.actionLotControlPicker,
        ]}
      >
        {/* Down arrow button: smaller lot. Dimmed and disabled when it cannot be used. */}
        <Pressable
          style={[
            baseStyles.actionLotAdjustButton,
            compactPane && baseStyles.actionLotAdjustButtonCompact,
            (!canUseDecreaseLotControl || tradeControlsDisabled) && baseStyles.actionLotAdjustButtonDisabled,
          ]}
          onPress={handleDecreaseLotPress}
          disabled={!canUseDecreaseLotControl || tradeControlsDisabled}
          accessibilityState={{ disabled: !canUseDecreaseLotControl || tradeControlsDisabled }}
          accessibilityLabel="Decrease lot"
          testID="chart-trade-lot-decrease-button"
          hitSlop={LOT_ADJUST_HIT_SLOP}
          activateOnPressIn
        >
          {/* Down arrow icon. Kept permanently visible on Android (zero mount/unmount during IME glide);
              hidden on iOS when not typing because the committed overlay draws it on top. */}
          <Ionicons
            name="chevron-down"
            size={12}
            style={[
              themeStyles.actionLotAdjustIcon,
              { marginLeft: compactPane ? 0 : LOT_CHEVRON_INWARD_MARGIN },
              (!canUseDecreaseLotControl || tradeControlsDisabled) && themeStyles.actionLotAdjustIconDisabled,
              !keepPersistentAndroidInput && !isLotEditing && baseStyles.actionLotUnderlayIconHidden,
            ]}
          />
        </Pressable>

        {/* Center lot value / inline numeric editor. On Android, keep the
            decimal-pad TextInput persistently mounted and ALWAYS visible
            (opacity 1, caretHidden=false) under a transparent tap/long-press
            overlay so tapping focuses synchronously on frame 0 with ZERO React
            setState, ZERO Fabric ShadowTree commits mid-glide, ZERO duplicate
            showSoftInput(), and ZERO IME detachment on close (no QWERTY flash). */}
        {keepPersistentAndroidInput ? (
          <View style={baseStyles.actionLotCenterSlot}>
            <View style={baseStyles.actionLotInputWrap}>
              <TextInput
                ref={lotInputRef}
                style={androidInputStyle}
                value={androidInputValue}
                onFocus={onEditLot}
                onChangeText={handleAndroidDraftChange}
                onBlur={onLotDraftBlur}
                onEndEditing={onLotDraftEndEditing}
                keyboardType="decimal-pad"
                keyboardAppearance={isDark ? 'dark' : 'light'}
                returnKeyType="done"
                blurOnSubmit={false}
                autoFocus={Platform.OS === 'ios' && isLotEditing}
                selectTextOnFocus
                showSoftInputOnFocus
                caretHidden={false}
                underlineColorAndroid="transparent"
                importantForAutofill="no"
                autoComplete="off"
                autoCorrect={false}
                spellCheck={false}
                onSubmitEditing={onLotDraftSubmit}
                inputAccessoryViewID={Platform.OS === 'ios' ? IOS_LOT_INPUT_ACCESSORY_ID : undefined}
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

            <View
              pointerEvents={isLotEditing ? 'none' : 'auto'}
              style={baseStyles.actionLotPillOverlay}
            >
              <Pressable
                style={baseStyles.actionLotPill}
                onPress={handleLotCenterPress}
                onLongPress={handleLotCenterLongPress}
                disabled={tradeControlsDisabled || isLotEditing}
                accessibilityState={{ disabled: tradeControlsDisabled || isLotEditing }}
                accessibilityLabel="Edit lot"
                testID="chart-trade-lot-value-button"
                hitSlop={LOT_VALUE_HIT_SLOP}
                activateOnPressIn
              />
            </View>
          </View>
        ) : isLotEditing ? (
          <>
            <View style={baseStyles.actionLotInputWrap}>
              {/* Lot text field: decimal keyboard, selects all text and opens the keyboard at once. */}
              <TextInput
                ref={lotInputRef}
                style={inputStyle}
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
            >
              {lotDisplayText}
            </Text>
          </Pressable>
        )}

        {/* Up arrow button: bigger lot. Dimmed and disabled when it cannot be used. */}
        <Pressable
          style={[
            baseStyles.actionLotAdjustButton,
            compactPane && baseStyles.actionLotAdjustButtonCompact,
            (!canUseIncreaseLotControl || tradeControlsDisabled) && baseStyles.actionLotAdjustButtonDisabled,
          ]}
          onPress={handleIncreaseLotPress}
          disabled={!canUseIncreaseLotControl || tradeControlsDisabled}
          accessibilityState={{ disabled: !canUseIncreaseLotControl || tradeControlsDisabled }}
          accessibilityLabel="Increase lot"
          testID="chart-trade-lot-increase-button"
          hitSlop={LOT_ADJUST_HIT_SLOP}
          activateOnPressIn
        >
          {/* Up arrow icon, kept visible on Android (zero mount/unmount mid-glide); hidden on iOS when not typing. */}
          <Ionicons
            name="chevron-up"
            size={12}
            style={[
              themeStyles.actionLotAdjustIcon,
              { marginRight: compactPane ? 0 : LOT_CHEVRON_INWARD_MARGIN },
              (!canUseIncreaseLotControl || tradeControlsDisabled) && themeStyles.actionLotAdjustIconDisabled,
              !keepPersistentAndroidInput && !isLotEditing && baseStyles.actionLotUnderlayIconHidden,
            ]}
          />
        </Pressable>
      </View>

      {/* When not typing (non-Android), draw the arrows and lot value again on top, as a picture only (it
          ignores touches; the real buttons are underneath). On Android, the persistent TextInput and
          chevrons stay visible permanently so opening/closing never mounts or unmounts 6 Fabric views. */}
      {!keepPersistentAndroidInput && !isLotEditing ? (
        <View
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={baseStyles.actionLotCommittedOverlay}
        >
          {/* Left part of the overlay: the down arrow, dimmed when it cannot be used. */}
          <View style={[
            baseStyles.actionLotCommittedIconBox,
            compactPane && baseStyles.actionLotCommittedIconBoxCompact,
          ]}>
            <Ionicons
              name="chevron-down"
              size={12}
              style={[
                themeStyles.actionLotAdjustIcon,
                { marginLeft: compactPane ? 0 : LOT_CHEVRON_INWARD_MARGIN },
                (!canUseDecreaseLotControl || tradeControlsDisabled) && themeStyles.actionLotAdjustIconDisabled,
              ]}
            />
          </View>

          {/* The lot value; red when invalid. */}
          <Text
            style={[textBaseStyles.actionLotValue, baseStyles.actionLotCommittedValue, themeStyles.actionLotValue, lotInvalid && { color: INVALID_LOT_COLOR }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {lotDisplayText}
          </Text>

          {/* Right part of the overlay: the up arrow, dimmed when it cannot be used. */}
          <View style={[
            baseStyles.actionLotCommittedIconBox,
            compactPane && baseStyles.actionLotCommittedIconBoxCompact,
          ]}>
            <Ionicons
              name="chevron-up"
              size={12}
              style={[
                themeStyles.actionLotAdjustIcon,
                { marginRight: compactPane ? 0 : LOT_CHEVRON_INWARD_MARGIN },
                (!canUseIncreaseLotControl || tradeControlsDisabled) && themeStyles.actionLotAdjustIconDisabled,
              ]}
            />
          </View>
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
  onOpenLotEditor,
  isLotEditing = false,
  lotDraft,
  lotInputRef,
  onLotDraftChange,
  onLotDraftBlur,
  onLotDraftEndEditing,
  onLotDraftSubmit,
  onDecreaseLot,
  onIncreaseLot,
  variant = 'compact',
  executionDisabled = false,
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

  // Use the narrow layout when asked, or when the bar is narrower than 360 points.
  // Measure the pane itself: tablet split charts can be narrower than the window.
  const compactPane = requestedCompactPane || (controlWidth ?? windowWidth) < 360;

  // Make the row taller when the user picked a bigger text size.
  const footerRowHeight = Math.ceil(COMPACT_TRADE_FOOTER_ROW_HEIGHT * Math.max(1, fontScale));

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
  const oneClickAccepted = useUserPreferences((state) => state.oneClickAccepted);

  // With one-click trading OFF, a tap opens the Order Ticket. Load that screen's code and data in
  // advance so it opens fast. useEffect = runs after the screen is drawn and again when the listed
  // values change.
  React.useEffect(() => {
    // Bar not active, or one-click is on (no Order Ticket needed): skip.
    if (!active || oneClickAccepted) return;
    preloadDeferredRouteModule(
      ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
      loadOrderTicketScreenRoute,
    );

    prefetchOrderTicketData(resolveTradingLoginString(), symbol);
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

  // Both prices are real: remember them as the last good prices for this account and symbol.
  if (
    Number.isFinite(resolvedDisplayBid) &&
    resolvedDisplayBid > 0 &&
    Number.isFinite(resolvedDisplayAsk) &&
    resolvedDisplayAsk > 0
  ) {
    retainedDisplayQuoteRef.current = {
      scopeKey: displayQuoteScopeKey,
      bid: resolvedDisplayBid,
      ask: resolvedDisplayAsk,
    };
  }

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

  // What each arrow does: open the lot picker when there is one, else step the lot, else nothing.
  const decreaseLotPressBehavior = resolveFooterLotChevronPressBehavior({
    hasStepAction: typeof onDecreaseLot === 'function',
    hasLotPickerAction: typeof lotPickerAction === 'function',
  });

  const increaseLotPressBehavior = resolveFooterLotChevronPressBehavior({
    hasStepAction: typeof onIncreaseLot === 'function',
    hasLotPickerAction: typeof lotPickerAction === 'function',
  });

  // Can the lot still go down / up one step within the allowed lot limits?
  const { canDecreaseLot, canIncreaseLot } = resolveFooterLotChevronState({
    lotSize,
    bounds: volumeBounds,
    hasDecreaseAction: decreaseLotPressBehavior !== 'none',
    hasIncreaseAction: increaseLotPressBehavior !== 'none',
  });

  // An arrow is usable when it opens the picker, or when one more step is allowed.
  const canOpenDecreaseLotPicker = decreaseLotPressBehavior === 'picker' && typeof lotPickerAction === 'function';
  const canOpenIncreaseLotPicker = increaseLotPressBehavior === 'picker' && typeof lotPickerAction === 'function';
  const canUseDecreaseLotControl = canOpenDecreaseLotPicker || canDecreaseLot;
  const canUseIncreaseLotControl = canOpenIncreaseLotPicker || canIncreaseLot;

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

  // What the down arrow does on tap: step down, open the picker in "smaller" mode, or nothing.
  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  const handleDecreaseLotPress = React.useMemo(() => {
    if (!canUseDecreaseLotControl) return undefined;
    if (decreaseLotPressBehavior === 'step') return onDecreaseLot;
    if (decreaseLotPressBehavior === 'picker' && lotPickerAction) {
      return () => lotPickerAction('decrease');
    }

    return undefined;
  }, [canUseDecreaseLotControl, decreaseLotPressBehavior, lotPickerAction, onDecreaseLot]);

  // What the up arrow does on tap: step up, open the picker in "bigger" mode, or nothing.
  const handleIncreaseLotPress = React.useMemo(() => {
    if (!canUseIncreaseLotControl) return undefined;
    if (increaseLotPressBehavior === 'step') return onIncreaseLot;
    if (increaseLotPressBehavior === 'picker' && lotPickerAction) {
      return () => lotPickerAction('increase');
    }

    return undefined;
  }, [canUseIncreaseLotControl, increaseLotPressBehavior, lotPickerAction, onIncreaseLot]);

  // "Apply" on the iPhone keyboard bar: submit the typed lot.
  const handleLotAccessoryApply = React.useCallback(() => {
    onLotDraftSubmit?.();
  }, [onLotDraftSubmit]);

  // The trade handler: what happens on a Buy / Sell tap, and the busy / disabled flags.
  const {
    handleTrade,
    isChartTradeActionBusy,
    isChartTradeActionVisuallyLocked,
    chartTradeActionDisabled,
    isCurrentChartSymbol,
  } = useTradeHandler({
    symbol,
    variant,
    executionDisabled,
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

  // The lot box is disabled only when the bar is not for the current chart symbol.
  // Lot chrome only cares about identity + invalid draft — not quote integrity.
  const tradeControlsDisabled = !isCurrentChartSymbol;

  // Buy / Sell are blocked when the handler says so (wrong symbol, no tradable price) or the lot
  // size is invalid.
  // The helper includes both selected-symbol identity and executable quote
  // freshness. The press handler still rechecks to close the render-to-tap race.
  const tradeBlocked = chartTradeActionDisabled || lotInvalid;
  // In investor read-only mode, keep Buy / Sell visible and tappable so tapping
  // them always opens the "User Password Required" popup.
  const tradeButtonDisabled = investorReadOnly ? !isCurrentChartSymbol : tradeBlocked;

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
  const sellBusy = isChartTradeActionBusy('sell') || isChartTradeActionVisuallyLocked('sell');
  const buyBusy = isChartTradeActionBusy('buy') || isChartTradeActionVisuallyLocked('buy');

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
            tradeButtonDisabled && baseStyles.chartTradeActionButtonDisabled,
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
          <Text style={baseStyles.chartTradeMarketActionTitle}>{sellAction.marketLabel}</Text>
          <Text style={baseStyles.chartTradeMarketActionMeta}>
            {lotDisplayText} Lots · {formattedBid}
          </Text>
        </Pressable>

        {/* Big BUY button, same rules as SELL. */}
        <Pressable
          style={[
            baseStyles.chartTradeMarketActionButton,
            { backgroundColor: buyColor },
            buyBusy && baseStyles.chartTradeMarketActionButtonBusy,
            tradeButtonDisabled && baseStyles.chartTradeActionButtonDisabled,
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
          <Text style={baseStyles.chartTradeMarketActionTitle}>{buyAction.marketLabel}</Text>
          <Text style={baseStyles.chartTradeMarketActionMeta}>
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
      onLayout={(event) => {
        const nextWidth = Math.round(event.nativeEvent.layout.width);
        if (nextWidth > 0) setControlWidth((current) => current === nextWidth ? current : nextWidth);
      }}
    >
      {/* SELL tile slot. */}
      <View style={[baseStyles.actionButtonSlot, { backgroundColor: sellTileColor, height: footerRowHeight }]}>
        {/* SELL button: red tile; light border while busy; dimmed when the lot is invalid or
            trading is blocked. Reacts on the very first touch with no delay. */}
        <Pressable
          style={[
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
            lotInvalid && baseStyles.actionBtnLotInvalid,
            tradeButtonDisabled && baseStyles.chartTradeActionButtonDisabled,
          ]}
          disabled={tradeButtonDisabled}
          accessibilityState={{ disabled: tradeButtonDisabled, busy: isChartTradeActionBusy('sell') }}
          onPress={tradeButtonDisabled ? undefined : () => handleTrade('sell')}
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
            <Text style={baseStyles.actionBtnLabelTitle}>{sellAction.displayLabel}</Text>
          </View>
          <ChartTradeButtonPriceText text={formattedBid} testID="chart-trade-sell-price-text" compact={compactPane} />
        </Pressable>
      </View>

      {/* Lot box slot in the middle (narrower in compact mode). Memoized so 60 fps quote ticks never re-render the focused TextInput. */}
      <View style={[baseStyles.actionLotSlot, compactPane && baseStyles.actionLotSlotCompact, themeStyles.actionLotSlot, { height: footerRowHeight }]}>
        <ChartTradeLotSlotContent
          isDark={isDark}
          compactPane={compactPane}
          isLotEditing={isLotEditing}
          hasLotValueEditor={hasLotValueEditor}
          hasLotPicker={typeof lotPickerAction === 'function'}
          canUseDecreaseLotControl={canUseDecreaseLotControl}
          canUseIncreaseLotControl={canUseIncreaseLotControl}
          tradeControlsDisabled={tradeControlsDisabled}
          lotDraft={lotDraft}
          lotDisplayText={lotDisplayText}
          lotInvalid={lotInvalid}
          lotInputRef={lotInputRef}
          onEditLot={onEditLot}
          handleLotCenterPress={memoizedLotCenterPress}
          handleLotCenterLongPress={handleLotCenterLongPress}
          handleDecreaseLotPress={handleDecreaseLotPress}
          handleIncreaseLotPress={handleIncreaseLotPress}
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
          style={[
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
            lotInvalid && baseStyles.actionBtnLotInvalid,
            tradeButtonDisabled && baseStyles.chartTradeActionButtonDisabled,
          ]}
          disabled={tradeButtonDisabled}
          accessibilityState={{ disabled: tradeButtonDisabled, busy: isChartTradeActionBusy('buy') }}
          onPress={tradeButtonDisabled ? undefined : () => handleTrade('buy')}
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
            <Text style={baseStyles.actionBtnLabelTitle}>{buyAction.displayLabel}</Text>
          </View>
          <ChartTradeButtonPriceText text={formattedAsk} testID="chart-trade-buy-price-text" compact={compactPane} />
        </Pressable>
      </View>
    </View>
  );
});
