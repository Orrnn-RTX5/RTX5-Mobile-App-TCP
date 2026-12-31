// =============================================================================
// FILE: ChartTradeFeature.tsx
//
// The trade panel of the chart screen: everything the user needs to place a trade without leaving
// the chart. The chart screen uses the two exported pieces at the bottom of this file:
// - ChartTradeOverlayLayer: the trade "sheet" that slides up over the chart. It has a drag handle,
//   a pinned header (symbol, SL / TP / expand buttons, order type tabs) and, when expanded, a
//   scrolling body (volume, bid / ask, trigger and stop limit price, SL / TP, expiration, comment,
//   Sell / Buy or "Place" button, live tick graph). It also places the floating Sell / Lot / Buy
//   row used while the keyboard is open, and the footer lot picker.
// - ChartTradeInlineFooter: the normal Sell / Lot / Buy row under the chart.
// Smaller pieces above them, in order: header buttons, volume section, SL / TP section, the older
// single-piece sheet content (only used by a hidden compatibility copy), pinned header, scrolling
// body and drag handle. This file only draws. All values ("sheet", "footer") and all actions
// ("handlers") come from ChartScreen.native.tsx. Heavy parts such as the live Sell / Buy buttons
// are also passed in as "components". Trading words used here: symbol (EURUSD, XAUUSD...), bid /
// ask (sell / buy price), lot / volume (trade size), position (an open trade), pending order (an
// order waiting for a price), SL / TP (stop loss / take profit), margin (money the broker holds
// for a trade).
// =============================================================================

// Imports: shared trade pieces (pending order fields, price drag control, tick graph), the fast
// button, price formatting, icons, theme, translation, React Native building blocks, gesture and
// animation libraries, and the small helper rules that decide how the trade sheet looks.
import { PendingExpirationPicker } from '../../trade/PendingOrderFields';
import { PriceDragControl } from '../../trade/PriceDragControl';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { useLiveQuoteSnapshot } from '../../quotes/useLiveQuotes';
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { useTheme } from '../../../ui/theme/useTheme';
import {
  Animated as RNAnimated, type LayoutChangeEvent, Platform, ScrollView, Text, TextInput, View
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { ChartAnimatedView, USE_LEGACY_ANDROID_CHART_ANIM } from '../chartLegacyAndroidAnimation';
import { CHART_ORDER_TYPES, getChartOrderSide, isPendingChartOrderType } from '../chartTradeOrderUtils';
import { COMPACT_TRADE_FOOTER_ROW_HEIGHT } from './ChartTradeButtonsFeature/styles';
import {
  resolveChartTradeSheetFrameHeight,
  resolveFooterTradeDockBottom,
  shouldRenderChartTradeSheetBody,
  shouldShowChartTradeSheetHandle,
  shouldShowChartTradeSheetMarketExecutionButtons,
} from '../chartTradeInteractionUtils';

// Checks that ask the active broker connection which trade features it supports right now.
import { isPendingOrderPlacementBackendLocked, isPendingOrderTypeBackendLocked } from '../../trade/tradeBackendCapabilities';
import { getActiveSltpUnavailableMessage } from '../../trade/tradeBackendCapabilities';
import { PENDING_ORDER_PREVIEW_MESSAGE } from '../../../config/pendingOrderAvailability';
import { useTranslation } from '../../../i18n/useTranslation';

// The portal moves the trade sheet so it draws above the bottom tab bar, without opening a native
// modal window.
import { ChartTradeSheetPortal } from '../../../ui/navigation/ChartTradeSheetPortal';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// How far above the bottom edge the footer lot picker pop-up sits (in screen points).
const FOOTER_LOT_PICKER_BASE_OFFSET = 54;

// Small gap kept under the Sell / Lot / Buy row on Android while the lot field is being edited.
const FOOTER_TRADE_DOCK_ANDROID_BOTTOM_SAFE_GAP = 12;

// An empty box with the same height as the footer trade row. It keeps the space when the row
// itself is hidden, so the chart above does not jump.
const INLINE_FOOTER_TRADE_ROW_RESERVE_STYLE = { height: COMPACT_TRADE_FOOTER_ROW_HEIGHT };

// Hoisted static style constants (plain frozen objects so both React Native and VM test sandboxes
// reuse identical object references without per-render allocations).
const TF_STYLES = Object.freeze({
  disabledOpacity: Object.freeze({ opacity: 0.5 }),
  displayNone: Object.freeze({ display: 'none' as const }),
  flexCenter: Object.freeze({ flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const }),
  flexCenterH34: Object.freeze({ flex: 1, height: 36, alignItems: 'center' as const, justifyContent: 'center' as const }),
  bidRowHalf: Object.freeze({ flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, paddingRight: 12 }),
  askRowHalf: Object.freeze({ flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, paddingLeft: 12 }),
  rowFlex1: Object.freeze({ flexDirection: 'row' as const, alignItems: 'center' as const, flex: 1, minWidth: 0 }),
  gap8: Object.freeze({ gap: 8 }),
  spacedCards: Object.freeze({ gap: 0, marginTop: 0, marginBottom: 8 }),
  shrink0: Object.freeze({ flexShrink: 0 }),
  metricCell: Object.freeze({ flex: 1, paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 1 }),
  positionHeaderRow: Object.freeze({ flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginBottom: 4 }),
  stepperSignTextBase: Object.freeze({ fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }),
  stepperSignLgTextBase: Object.freeze({ fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 17 }),
  tabularBaseTextBase: Object.freeze({ fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums' as const] }),
  tabularSmTextBase: Object.freeze({ fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums' as const] }),
  eyebrowXsTextBase: Object.freeze({ fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.2 }),
  mutedSmTextBase: Object.freeze({ fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium }),
  mutedMicroTextBase: Object.freeze({ fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium }),
  labelMdTextBase: Object.freeze({ flex: 1, minWidth: 0, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.1 }),
  divider16Base: Object.freeze({ width: 1, height: 16 }),
  divider24Base: Object.freeze({ width: 1, height: 24 }),
  bidAskCardBase: Object.freeze({
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 44,
    borderBottomWidth: 1,
    paddingHorizontal: 0,
    paddingVertical: 10,
  }),
  paramRowCardBase: Object.freeze({
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    minHeight: 50,
    paddingHorizontal: 0,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 10,
  }),
  stepperBoxBase: Object.freeze({
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexShrink: 0,
    width: 176,
    height: 36,
    backgroundColor: 'transparent',
  }),
  stepperBtnLeftBase: Object.freeze({
    width: 36,
    height: 36,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  }),
  stepperBtnRightBase: Object.freeze({
    width: 36,
    height: 36,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  }),
});

// The chart screen passes these components in from outside. This file only places them. It does
// not import them itself, so it stays free of their heavy code.
type TradeFeatureComponents = {
  LiveQuotePairHeader: React.ComponentType<any>;
  LiveTradeButtons: React.ComponentType<any>;
  PendingOrderPreviewChart: React.ComponentType<any>;
  ChartTradeVolumeSlider: React.ComponentType<any>;
  ChartFooterLotPicker: React.ComponentType<any>;
};

// Isolated live Bid/Ask row: subscribes directly to the live quote snapshot only
// while the sheet body is active, so tick updates repaint just these two numbers
// instead of re-rendering ChartScreen and the portal host on every quote tick.
const ChartTradeLiveBidAskRow = React.memo(function ChartTradeLiveBidAskRow({
  symbol,
  active,
  fallbackBid,
  fallbackAsk,
  decimals,
  borderColor,
  textColor,
  textMuted,
  dash = '--',
}: {
  symbol: string;
  active: boolean;
  fallbackBid: number;
  fallbackAsk: number;
  decimals: number;
  borderColor: string;
  textColor: string;
  textMuted: string;
  dash?: string;
}) {
  const { t } = useTranslation();
  const liveQuote =
    typeof useLiveQuoteSnapshot === 'function'
      ? useLiveQuoteSnapshot(symbol, active, 250)
      : undefined;
  const bid =
    typeof liveQuote?.bid === 'number' && Number.isFinite(liveQuote.bid) && liveQuote.bid > 0
      ? liveQuote.bid
      : fallbackBid;
  const ask =
    typeof liveQuote?.ask === 'number' && Number.isFinite(liveQuote.ask) && liveQuote.ask > 0
      ? liveQuote.ask
      : fallbackAsk;

  return (
    <View
      style={[
        TF_STYLES.bidAskCardBase,
        { borderBottomColor: borderColor },
      ]}
    >
      <View style={TF_STYLES.bidRowHalf}>
        <Text style={[TF_STYLES.eyebrowXsTextBase, { color: textMuted }]}>{t('Bid')}</Text>
        <Text numberOfLines={1} style={[TF_STYLES.tabularBaseTextBase, { color: textColor }]}>
          {bid > 0 ? formatBackendPrice(bid, dash, decimals) : dash}
        </Text>
      </View>

      {/* Thin divider between bid and ask. */}
      <View style={[TF_STYLES.divider16Base, { backgroundColor: borderColor }]} />
      <View style={TF_STYLES.askRowHalf}>
        <Text style={[TF_STYLES.eyebrowXsTextBase, { color: textMuted }]}>{t('Ask')}</Text>
        <Text numberOfLines={1} style={[TF_STYLES.tabularBaseTextBase, { color: textColor }]}>
          {ask > 0 ? formatBackendPrice(ask, dash, decimals) : dash}
        </Text>
      </View>
    </View>
  );
});

// Small row of buttons at the top of the trade sheet: an "SL" chip, a "TP" chip and an expand or
// collapse arrow. SL = stop loss (close the trade at a set loss); TP = take profit (close the
// trade at a set profit).
const ChartTradeSheetHeaderActions = React.memo(function ChartTradeSheetHeaderActions({
  styles,
  colors,
  sheet,
  handlers,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  sheet: any;
  handlers: any;
}) {
  // The translate function: turns an English text key into the user's language.
  const { t } = useTranslation();

  // Is a stop loss / take profit already switched on for this trade.
  const slEnabled = !!sheet.chartTradeSlEnabled;
  const tpEnabled = !!sheet.chartTradeTpEnabled;

  // True when the user is editing SL/TP straight from a position line on the chart.
  const isDirectMarketProtection = !!sheet.chartDirectProtectionActive;

  // The user must first pick which open trade to change. This happens for a market order when the
  // symbol has more than one open position and none is chosen yet, or the chosen one has gone
  // away.
  const selectionRequired =
    !isDirectMarketProtection &&
    !isPendingChartOrderType(sheet.chartTradeOrderType) &&
    (
      !!sheet.chartPositionSelectionInvalid ||
      (
        Array.isArray(sheet.chartPositionCandidates) &&
        sheet.chartPositionCandidates.length > 1 &&
        !sheet.chartSelectedPositionTicket
      )
    );

  // SL/TP chips are locked when the broker does not support SL/TP, or when a position must be
  // picked first.
  const protectionControlsDisabled =
    !!sheet.chartProtectionBackendLocked || selectionRequired;

  return (
    // Row that holds the three buttons.
    <View style={styles.chartTradeQuickActions}>
      {/* "SL" chip. Tapping it turns the stop loss on or off. It is faded out when locked. */}
      <Pressable
        style={[
          styles.chartTradeQuickChip,
          styles.chartTradeQuickChipSl,
          slEnabled && styles.chartTradeQuickChipSlActive,
          protectionControlsDisabled && TF_STYLES.disabledOpacity,
        ]}
        onPress={() => handlers.onToggleStopLevel('sl')}
        disabled={protectionControlsDisabled}

        // React to the touch at once, with no small delay.
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={t('Stop Loss')}
        accessibilityState={{ selected: slEnabled, disabled: protectionControlsDisabled }}
      >
        <Text
          style={[
            styles.chartTradeQuickChipText,
            styles.chartTradeQuickChipTextSl,
            slEnabled && styles.chartTradeQuickChipTextActive,
          ]}
        >
          SL
        </Text>
      </Pressable>

      {/* "TP" chip. Tapping it turns the take profit on or off. */}
      <Pressable
        style={[
          styles.chartTradeQuickChip,
          styles.chartTradeQuickChipTp,
          tpEnabled && styles.chartTradeQuickChipTpActive,
          protectionControlsDisabled && TF_STYLES.disabledOpacity,
        ]}
        onPress={() => handlers.onToggleStopLevel('tp')}
        disabled={protectionControlsDisabled}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={t('Take Profit')}
        accessibilityState={{ selected: tpEnabled, disabled: protectionControlsDisabled }}
      >
        <Text
          style={[
            styles.chartTradeQuickChipText,
            styles.chartTradeQuickChipTextTp,
            tpEnabled && styles.chartTradeQuickChipTextActive,
          ]}
        >
          TP
        </Text>
      </Pressable>

      {/* Arrow button that opens the full trade panel, or shrinks it back when it is already open.
          Visual validity cue in collapsed mode: bright blue when the pending draft is ready to
          place, muted when trigger price, Stop Limit price, or SL/TP still needs adjustment
          (stays tappable so the user can always expand to inspect the warning or type prices). */}
      <Pressable
        style={styles.chartTradeQuickExpandButton}
        onPress={handlers.onToggleSheetMode}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={
          sheet.chartTradeSheetMode === 'expanded' ? t('Collapse trade panel') : t('Expand trade panel')
        }
      >
        {/* Down arrow when the panel is open (to close it), forward arrow when it is small (to open
            it). */}
        <Ionicons
          name={sheet.chartTradeSheetMode === 'expanded' ? 'chevron-down' : 'arrow-forward'}
          size={20}
          color={
            sheet.chartTradeSheetMode !== 'expanded'
            && isPendingChartOrderType(sheet.chartTradeOrderType)
            && Boolean(sheet.disablePendingTradePlaceButton)
              ? colors.textMuted
              : colors.blue
          }
        />
      </Pressable>

      {/* Cancel button that immediately dismisses and clears any active pending order or SL/TP draft. */}
      {typeof handlers.onCancelTradeSheet === 'function' ? (
        <Pressable
          style={styles.chartTradeQuickCancelButton}
          onPress={handlers.onCancelTradeSheet}
          unstable_pressDelay={0}
          accessibilityRole="button"
          accessibilityLabel={t('Cancel')}
        >
          <Ionicons name="close" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
});

// Props for the main trade sheet content. "sheet" holds all the current values (order type,
// volume, prices...) and "handlers" holds all the functions to call when the user changes
// something. Both come from the chart screen.
type ChartTradeSheetContentProps = {
  components: TradeFeatureComponents;
  styles: any;
  isDark: boolean;
  colors: {
    blue: string;
    textMuted: string;
    sellPrimary: string;
  };

  // Data for the symbol title line. A symbol is the traded market, for example EURUSD or XAUUSD.
  // Bid is the sell price, ask is the buy price.
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  handlers: any;

  // Optional scroll box reference, so the parent can scroll the sheet.
  tabs: {
    scrollRef?: React.RefObject<ScrollView | null>;
  };
  sheetScrollRef?: React.RefObject<ScrollView | null>;
};

// Volume section of the trade sheet. Volume is the trade size in lots. It shows three parts, top
// to bottom:
// 1. A "Volume" row with minus and plus buttons around a text field, and a button that switches
//    between showing lots and margin.
// 2. A slider to change the volume by dragging.
// 3. A small info strip: margin (or lots), balance (or max volume) and free margin.
function ChartTradeVolumeSection({
  styles,
  colors,
  sheet,
  handlers,
}: {
  ChartTradeVolumeSlider?: React.ComponentType<any>;
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  sheet: any;
  handlers: any;
  useMtPendingTradeSheetLayout: boolean;
}) {
  // Read the current color theme (dark or light). Each color has a dark-theme fallback.
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';

  // In "margin" mode the field shows money, so the info strip shows lots and the maximum volume
  // instead. In normal mode the field shows lots, so the strip shows margin and balance.
  const isMarginMode = sheet.chartTradeVolumeDisplayMode === 'margin';
  const primaryMetricLabel = isMarginMode ? t('Lots') : t('Margin');
  const primaryMetricValue = isMarginMode
    ? sheet.passiveLotDisplay
    : `${sheet.chartTradeMarginEstimate} ${sheet.accountCurrency}`;

  const secondaryMetricLabel = isMarginMode ? t('Max') : t('Balance');
  const secondaryMetricValue = isMarginMode
    ? sheet.chartTradeMaxVolumeDisplay
    : `${sheet.accountBalance} ${sheet.accountCurrency}`;

  // useRef = a box that keeps a value between redraws without causing a redraw. These two boxes
  // hold the timers used while a plus or minus button is held down.
  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdIntervalRef = React.useRef<ReturnType<typeof setInterval> | null>(null);

  // The newest volume value. Kept in a box so fast repeated steps build on each other, even before
  // the screen redraws with the new value.
  const latestVolRef = React.useRef<number>(Number(sheet.tradeVolume) || 0.01);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Here it copies a new valid volume from the parent into the box.
  React.useEffect(() => {
    const vol = Number(sheet.tradeVolume);
    if (Number.isFinite(vol) && vol > 0) {
      latestVolRef.current = vol;
    }
  }, [sheet.tradeVolume]);

  // Keep latestVolRef aligned with a valid actively typed Trade Sheet draft so tapping or holding
  // +/- steps from the typed lot rather than an older committed value (without rolling back during
  // fast auto-repeat intervals).
  React.useEffect(() => {
    if (
      holdIntervalRef.current ||
      !sheet.chartTradeVolumeInputFocused ||
      typeof sheet.chartTradeVolumeDraft !== 'string'
    ) {
      return;
    }
    const parsedDraft = Number(sheet.chartTradeVolumeDraft.trim());
    if (Number.isFinite(parsedDraft) && parsedDraft > 0) {
      latestVolRef.current = parsedDraft;
    }
  }, [sheet.chartTradeVolumeDraft, sheet.chartTradeVolumeInputFocused]);

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  // Stops the repeat stepping when the user lifts the finger.
  const stopVolumeHold = React.useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  }, []);

  // When this section disappears, stop any timer that is still running.
  React.useEffect(() => () => stopVolumeHold(), [stopVolumeHold]);

  // Cancel any active 45 ms volume hold auto-repeat on OS interruption / backgrounding
  // so a dropped onPressOut can never leave the interval running in the background.
  React.useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      stopVolumeHold();
    }
  }), [stopVolumeHold]);

  // Moves the volume one step down (-1) or up (+1). The step can be multiplied for faster moves.
  // It uses the symbol's own step, minimum, maximum and decimals, with safe defaults when missing.
  const stepVolumeBy = React.useCallback((direction: -1 | 1, stepMult = 1) => {
    const baseStep = Number(sheet.tradeVolumeBounds?.stepVolume) > 0 ? Number(sheet.tradeVolumeBounds.stepVolume) : 0.01;
    const minVol = Number(sheet.tradeVolumeBounds?.minVolume) > 0 ? Number(sheet.tradeVolumeBounds.minVolume) : 0.01;
    const maxVol = Number(sheet.tradeVolumeBounds?.maxVolume) > 0 ? Number(sheet.tradeVolumeBounds.maxVolume) : 100;
    const decimals = Number.isFinite(Number(sheet.tradeVolumeBounds?.decimals)) ? Number(sheet.tradeVolumeBounds.decimals) : 2;

    // Round to the allowed number of decimals, then keep the result inside the minimum and
    // maximum.
    const factor = Math.pow(10, Math.max(0, decimals));
    const current = latestVolRef.current > 0 ? latestVolRef.current : minVol;
    const next = Math.min(maxVol, Math.max(minVol, Math.round((current + direction * baseStep * stepMult) * factor) / factor));

    // Remember the new value right away, then tell the parent.
    latestVolRef.current = next;
    handlers.onChangeTradeVolume?.(next);
  }, [handlers, sheet.tradeVolumeBounds]);

  // Called when a plus or minus button is pressed down. It steps once at once. If the finger stays
  // down for a short moment, it keeps stepping quickly, and goes faster the longer it is held.
  const startVolumeHold = React.useCallback((direction: -1 | 1) => {
    stopVolumeHold();
    stepVolumeBy(direction, 1);
    let ticks = 0;
    holdTimerRef.current = setTimeout(() => {
      holdIntervalRef.current = setInterval(() => {
        ticks += 1;

        // Speed up: normal steps first, then double steps, then five steps at a time.
        const mult = ticks > 18 ? 5 : ticks > 8 ? 2 : 1;
        stepVolumeBy(direction, mult);
      }, 45);
    }, 220);
  }, [stepVolumeBy, stopVolumeHold]);

  const primaryMetricDisplay = String(primaryMetricValue ?? '');
  const secondaryMetricDisplay = String(secondaryMetricValue ?? '');
  const freeMarginDisplay = `${sheet.accountFreeMargin} ${sheet.accountCurrency}`;

  return (
    // Column that holds the clean Volume row and the 3-column account metrics strip.
    <View style={{ gap: 0 }}>
      {/* Top row: "Volume" label, borderless minus / value / plus stepper, and lots/margin switcher. */}
      <View
        style={{
          minHeight: 50,
          borderBottomWidth: 1,
          borderBottomColor: borderColor,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <View
          style={{
            flex: 1,
            paddingVertical: 6,
            paddingRight: 10,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          {/* "Volume" label. */}
          <Text style={{ color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.1 }}>{t('Volume')}</Text>

          {/* Clean borderless minus / value / plus stepper (zero box outline or vertical lines). */}
          <View
            style={{
              height: 36,
              backgroundColor: 'transparent',
              flexDirection: 'row',
              alignItems: 'center',
            }}
          >
            {/* Minus button. Press and hold to keep lowering the volume. */}
            <Pressable
              onPressIn={() => startVolumeHold(-1)}
              onPressOut={stopVolumeHold}
              accessibilityRole="button"
              accessibilityLabel="Decrease Volume"
              unstable_pressDelay={0}
              style={{
                width: 34,
                height: 36,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>−</Text>
            </Pressable>

            {/* Text field where the user can type a volume. On Android, avoid mounting a dormant
                ReactEditText while the retained trade sheet is hidden (`opacity: 0`) alongside the
                live Chart WebView so HWUI never tries to allocate an offscreen ReactEditText layer
                when GPU context is unavailable (`RTX5-MOBILE-2M`). */}
            {Platform.OS === 'android' && !sheet.showChartTradeSheet ? (
              <Text
                numberOfLines={1}
                style={{
                  minWidth: 56,
                  height: 36,
                  lineHeight: 36,
                  paddingHorizontal: 6,
                  color: textColor,
                  textAlign: 'center',
                  fontSize: FONT_SIZE.lg,
                  fontWeight: FONT_WEIGHT.uiSemibold,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {sheet.chartTradeVolumePrimaryDisplay || sheet.passiveLotDisplay}
              </Text>
            ) : (
              <TextInput
                style={{
                  minWidth: 56,
                  height: 36,
                  paddingHorizontal: 6,
                  paddingVertical: 0,
                  color: textColor,
                  textAlign: 'center',
                  fontSize: FONT_SIZE.lg,
                  fontWeight: FONT_WEIGHT.uiSemibold,
                  fontVariant: ['tabular-nums'],
                }}
                value={sheet.chartTradeVolumeInputFocused ? sheet.chartTradeVolumeDraft : sheet.chartTradeVolumePrimaryDisplay}
                onFocus={handlers.onFocusTradeVolumeInput}
                onChangeText={handlers.onChangeTradeVolumeDraft}
                onBlur={handlers.onBlurTradeVolumeDraft}
                onEndEditing={handlers.onEndTradeVolumeDraft}
                keyboardType="decimal-pad"
                returnKeyType="done"
                selectTextOnFocus
                showSoftInputOnFocus
                onSubmitEditing={handlers.onSubmitTradeVolumeDraft}
                placeholder={sheet.passiveLotDisplay}
                placeholderTextColor="#94A3B8"
              />
            )}

            {/* Plus button. Press and hold to keep raising the volume. */}
            <Pressable
              onPressIn={() => startVolumeHold(1)}
              onPressOut={stopVolumeHold}
              accessibilityRole="button"
              accessibilityLabel="Increase Volume"
              unstable_pressDelay={0}
              style={{
                width: 34,
                height: 36,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>+</Text>
            </Pressable>
          </View>
        </View>

        {/* Subtle vertical separator before Lots/Margin toggle. */}
        <View style={{ width: 1, height: 20, backgroundColor: borderColor }} />

        {/* Button that switches the field between lots and margin (money). */}
        <Pressable
          style={{
            paddingLeft: 10,
            paddingRight: 0,
            paddingVertical: 6,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
          }}
          onPress={(event) => {
            // Keep this tap from also reaching the parts behind it.
            event.stopPropagation?.();
            handlers.onToggleTradeVolumeDisplayMode();
          }}
          hitSlop={8}
          unstable_pressDelay={0}
        >
          <Text
            style={{ color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.uiSemibold }}
            numberOfLines={1}
          >
            {/* While the user types, the field is always in lots, so the label says "Lots". */}
            {t(sheet.chartTradeVolumeInputFocused ? 'Lots' : sheet.chartTradeVolumeModeLabel)}
          </Text>
          <View
            style={{
              width: 16,
              height: 22,
              backgroundColor: 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View style={styles.chartTradeStepperLaunchIconStack}>
              <Ionicons name="chevron-up" size={10} color={textMuted} />
              <Ionicons name="chevron-down" size={10} color={textMuted} />
            </View>
          </View>
        </Pressable>
      </View>

      {/* Account metrics strip with three balanced columns separated by subtle vertical hairlines. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderBottomWidth: 1,
          borderBottomColor: borderColor,
          minHeight: 52,
          paddingVertical: 8,
        }}
      >
        {/* First column: margin in normal mode, lots in margin mode. */}
        <View style={{ flex: 1, paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Text style={{ color: textMuted, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium }} numberOfLines={1}>
            {primaryMetricLabel}
          </Text>
          <Text
            style={{ color: textColor, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}
            numberOfLines={1}
            adjustsFontSizeToFit={primaryMetricDisplay.length > 13}
          >
            {primaryMetricDisplay}
          </Text>
        </View>
        <View style={{ width: 1, height: 24, backgroundColor: borderColor }} />

        {/* Second column: balance in normal mode, maximum volume in margin mode. */}
        <View style={{ flex: 1, paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Text style={{ color: textMuted, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium }} numberOfLines={1}>
            {secondaryMetricLabel}
          </Text>
          <Text
            style={{ color: textColor, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}
            numberOfLines={1}
            adjustsFontSizeToFit={secondaryMetricDisplay.length > 13}
          >
            {secondaryMetricDisplay}
          </Text>
        </View>
        <View style={{ width: 1, height: 24, backgroundColor: borderColor }} />

        {/* Third column: free margin (money still free for new trades) with the account currency. */}
        <View style={{ flex: 1, paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Text style={{ color: textMuted, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium }} numberOfLines={1}>
            {t('Free Margin')}
          </Text>
          <Text
            style={{ color: textColor, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}
            numberOfLines={1}
            adjustsFontSizeToFit={freeMarginDisplay.length > 13}
          >
            {freeMarginDisplay}
          </Text>
        </View>
      </View>
    </View>
  );
}

// Stop loss and take profit section of the trade sheet. It shows, top to bottom:
// 1. A position picker when the symbol has open positions (open trades) and the user must choose
//    one.
// 2. A warning when the broker does not support SL/TP.
// 3. A "Stop Loss" card and a "Take Profit" card. Each card has a minus button, the price (tap it
//    to open the fine price stepper), a small clear "x" when a price is set, and a plus button.
function ChartTradeStopLevelsSection({
  styles,
  colors,
  symbolHeader,
  sheet,
  handlers,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  symbolHeader: { displayDecimals: number };
  sheet: any;
  handlers: any;
  useMtPendingTradeSheetLayout: boolean;
}) {
  // Theme colors, each with a dark-theme fallback.
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const stopPriceDecimals = Math.max(0, symbolHeader?.displayDecimals ?? 2);
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';

  // Which of SL / TP are switched on. The cards count as "active" when at least one is on.
  const slEnabled = !!sheet.chartTradeSlEnabled;
  const tpEnabled = !!sheet.chartTradeTpEnabled;
  const showStopControls = slEnabled || tpEnabled;
  const isDirectMarketProtection = !!sheet.chartDirectProtectionActive;

  // Where the last "change SL/TP on an open trade" request stands (saving, confirming, saved,
  // rejected...). It is "idle" when nothing has been sent.
  const modifyPhase = String(sheet.chartModifyTicketState?.phase ?? 'idle');

  // True while a request to the server is still waiting for its answer.
  const modifyAttemptActive = sheet.chartModifyTicketState?.activeAttemptId !== undefined;

  // The open positions on this symbol that the SL/TP change could apply to.
  const positionCandidates = Array.isArray(sheet.chartPositionCandidates)
    ? sheet.chartPositionCandidates
    : [];

  // The user must pick one position first: either the chosen one is gone, or there are several and
  // none is chosen. This only applies to market orders, not when editing straight from the chart
  // line.
  const positionSelectionRequired =
    !isDirectMarketProtection &&
    !isPendingChartOrderType(sheet.chartTradeOrderType) &&
    (
      !!sheet.chartPositionSelectionInvalid ||
      (positionCandidates.length > 1 && !sheet.chartSelectedPositionTicket)
    );

  // The connected broker does not allow SL/TP changes at all.
  const protectionCapabilityLocked = !!sheet.chartProtectionBackendLocked;

  // The user sent too many changes in a short time, so the app is waiting before allowing more.
  const modifyRateLimited = !!sheet.chartModifyRateLimited;

  // All SL/TP buttons are locked if any of the three reasons above is true.
  const protectionControlsDisabled =
    protectionCapabilityLocked || positionSelectionRequired || modifyRateLimited;

  // Short status word shown next to "Position". The first matching reason wins: not supported,
  // rate limited, must pick a position, then the stage of the last save request, then simply
  // "Active" or "Off".
  const protectionStatus = protectionCapabilityLocked
    ? t('Unavailable')
    : modifyRateLimited
      ? t('Rate limited')
      : positionSelectionRequired
        ? t('Select position')
        : modifyPhase === 'pending'
          ? t('Saving')
          : modifyPhase === 'reconciling' && modifyAttemptActive
            ? t('Confirming')
            : modifyPhase === 'unknown'
              ? t('Outcome unknown')
              : modifyPhase === 'changed_elsewhere'
                ? t('Changed elsewhere')
                : modifyPhase === 'position_unavailable'
                  ? t('Unavailable')
                  : modifyPhase === 'rejected'
                    ? t('Not saved')
                    : modifyPhase === 'saved'
                      ? t('Saved')
                      : showStopControls
                        ? t('Active')
                        : t('Off');

  // Show the position picker for market orders when there are positions to choose from, or when
  // the chosen one became invalid (so the user sees the error).
  const showPositionSelector =
    !isDirectMarketProtection &&
    !isPendingChartOrderType(sheet.chartTradeOrderType) &&
    (positionCandidates.length > 0 || !!sheet.chartPositionSelectionInvalid);

  // Called by the minus and plus buttons on the SL and TP cards.
  const handleStepStop = (kind: 'sl' | 'tp', direction: -1 | 1) => {
    // Do nothing while the controls are locked.
    if (protectionControlsDisabled) return;

    // Normal case: the parent knows how to move the price by one step, so let it do that.
    if (typeof handlers.onStepStopLevel === 'function') {
      handlers.onStepStopLevel(kind, direction);
      return;
    }

    // Fallback when the parent has no step function: switch the level on first, or open the price
    // stepper if it is already on.
    const enabled = kind === 'sl' ? slEnabled : tpEnabled;
    if (!enabled) {
      handlers.onToggleStopLevel?.(kind);
    } else if (kind === 'sl') {
      handlers.onOpenSlStepper?.();
    } else {
      handlers.onOpenTpStepper?.();
    }
  };

  return (
    // A fragment: groups the parts without adding an extra box around them.
    <>
      {/* Position picker: a title row, one button per open position, and an error line if needed. */}
      {showPositionSelector ? (
        <View style={[styles.chartTradePositionSelector, { paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: borderColor }]}>
          {/* Title "Position" with the status word on the right, shown only once a save has
              started. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
            <Text style={styles.chartTradeProtectionEyebrow}>{t('Position')}</Text>
            {modifyPhase !== 'idle' ? (
              <Text style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium }}>{protectionStatus}</Text>
            ) : null}
          </View>
          <View style={styles.chartTradePositionSelectorList}>
            {/* One button per open position. The chosen one is highlighted. */}
            {positionCandidates.map((position: any) => {
              // The ticket is the position's id number on the trading server.
              const ticket = String(position.id);
              const selected = String(sheet.chartSelectedPositionTicket ?? '') === ticket;

              return (
                <Pressable
                  key={ticket}
                  style={[
                    styles.chartTradePositionSelectorItem,
                    selected && styles.chartTradePositionSelectorItemSelected,
                  ]}
                  onPress={() => handlers.onSelectPositionTicket(ticket)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${t('Position')} ${ticket}`}
                >
                  <Text
                    style={[
                      styles.chartTradePositionSelectorTicket,
                      selected && styles.chartTradePositionSelectorTicketSelected,
                    ]}
                    numberOfLines={1}
                  >
                    {/* Ticket number and side, for example "#12345 BUY". */}
                    #{ticket} {String(position.side ?? '').toUpperCase()}
                  </Text>
                  <Text style={styles.chartTradePositionSelectorMeta} numberOfLines={1}>
                    {/* Size in lots and the open price, for example "0.10 @ 1.08345". */}
                    {Number(position.volume ?? 0).toFixed(2)} @ {formatBackendPrice(position.openPrice ?? 0)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Red help text: the chosen position has closed, or the user still has to choose one. */}
          {sheet.chartPositionSelectionInvalid ? (
            <Text style={styles.chartTradePositionSelectorError}>
              {t('The selected position is no longer available. Select another ticket.')}
            </Text>
          ) : positionCandidates.length > 1 && !sheet.chartSelectedPositionTicket ? (
            <Text style={styles.chartTradePositionSelectorError}>
              {t('Select the exact position ticket before changing SL/TP.')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Warning text when this broker does not support SL/TP. Screen readers announce it as an
          alert. */}
      {protectionCapabilityLocked ? (
        <Text style={[styles.chartTradePositionSelectorError, { paddingHorizontal: 12, paddingVertical: 6 }]} accessibilityRole="alert">
          {t(getActiveSltpUnavailableMessage())}
        </Text>
      ) : null}

      {/* The Stop Loss row: clean plain row with borderless stepper on the right. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 50,
          paddingHorizontal: 0,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: borderColor,
          gap: 10,
        }}
      >
        {/* Left side: orange SL badge + "Stop Loss" name + live projected P&L readout. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, gap: 8 }}>
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 6,
              backgroundColor: slEnabled ? '#C46315' : 'transparent',
              borderWidth: slEnabled ? 0 : 1.5,
              borderColor: '#EC7017',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Text style={{ color: slEnabled ? '#FFFFFF' : '#EC7017', fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.semibold }}>
              SL
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                color: textColor,
                fontSize: FONT_SIZE.md,
                fontWeight: FONT_WEIGHT.medium,
                letterSpacing: 0.1,
              }}
            >
              {t('Stop Loss')}
            </Text>
            {slEnabled && typeof sheet.chartTradeSlPnlLabel === 'string' && sheet.chartTradeSlPnlLabel ? (
              <Text
                numberOfLines={1}
                style={{
                  color: '#EC7017',
                  fontSize: FONT_SIZE.xs,
                  fontWeight: FONT_WEIGHT.medium,
                  fontVariant: ['tabular-nums'],
                  marginTop: 1,
                }}
              >
                {sheet.chartTradeSlPnlLabel}
              </Text>
            ) : null}
          </View>
        </View>

        {/* Right side: clean borderless minus, price, optional clear, and plus. */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            width: 176,
            height: 36,
            backgroundColor: 'transparent',
          }}
        >
          {/* Minus button for the stop loss. */}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('sl', -1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Decrease ${t('Stop Loss')}`}
            style={{
              width: 36,
              height: 36,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.4 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>−</Text>
          </Pressable>

          {/* The stop loss price. Tap it to open the price stepper. Shows "Not set" when no stop
              loss is set. */}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={handlers.onOpenSlStepper}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={t('Stop Loss')}
            style={{
              flex: 1,
              height: 36,
              paddingHorizontal: 4,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Price text: crisp value when set, muted "Not set" otherwise. */}
            {(() => {
              const slDisplayText =
                slEnabled && sheet.chartTradeSlPrice > 0
                  ? formatBackendPrice(sheet.chartTradeSlPrice, '--', stopPriceDecimals)
                  : t('Not set');
              return (
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit={slDisplayText.length > 9}
                  style={{
                    color: slEnabled && sheet.chartTradeSlPrice > 0 ? textColor : textMuted,
                    fontSize: FONT_SIZE.lg,
                    fontWeight: slEnabled && sheet.chartTradeSlPrice > 0 ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.medium,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {slDisplayText}
                </Text>
              );
            })()}
          </Pressable>

          {/* Small "x" button that removes the stop loss. Only shown when a price is set. */}
          {slEnabled && sheet.chartTradeSlPrice > 0 ? (
            <Pressable
              disabled={protectionControlsDisabled}
              onPress={() => handlers.onToggleStopLevel?.('sl')}
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={`Clear ${t('Stop Loss')}`}
              style={{
                width: 24,
                height: 36,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: protectionControlsDisabled ? 0.3 : 0.75,
              }}
            >
              <Text style={{ color: textMuted, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold }}>×</Text>
            </Pressable>
          ) : null}

          {/* Plus button for the stop loss. */}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('sl', 1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Increase ${t('Stop Loss')}`}
            style={{
              width: 36,
              height: 36,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.4 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>+</Text>
          </Pressable>
        </View>
      </View>

      {/* The Take Profit row: clean plain row with borderless stepper on the right. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 50,
          paddingHorizontal: 0,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: borderColor,
          gap: 10,
        }}
      >
        {/* Left side: green TP badge + "Take Profit" name + live projected P&L readout. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0, gap: 8 }}>
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 6,
              backgroundColor: tpEnabled ? '#389448' : 'transparent',
              borderWidth: tpEnabled ? 0 : 1.5,
              borderColor: '#36B34B',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Text style={{ color: tpEnabled ? '#FFFFFF' : '#36B34B', fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.semibold }}>
              TP
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                color: textColor,
                fontSize: FONT_SIZE.md,
                fontWeight: FONT_WEIGHT.medium,
                letterSpacing: 0.1,
              }}
            >
              {t('Take Profit')}
            </Text>
            {tpEnabled && typeof sheet.chartTradeTpPnlLabel === 'string' && sheet.chartTradeTpPnlLabel ? (
              <Text
                numberOfLines={1}
                style={{
                  color: '#36B34B',
                  fontSize: FONT_SIZE.xs,
                  fontWeight: FONT_WEIGHT.medium,
                  fontVariant: ['tabular-nums'],
                  marginTop: 1,
                }}
              >
                {sheet.chartTradeTpPnlLabel}
              </Text>
            ) : null}
          </View>
        </View>

        {/* Right side: clean borderless minus, price, optional clear, and plus. */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            width: 176,
            height: 36,
            backgroundColor: 'transparent',
          }}
        >
          {/* Minus button for the take profit. */}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('tp', -1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Decrease ${t('Take Profit')}`}
            style={{
              width: 36,
              height: 36,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.4 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>−</Text>
          </Pressable>

          {/* The take profit price. Tap it to open the price stepper. Shows "Not set" when none is
              set. */}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={handlers.onOpenTpStepper}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={t('Take Profit')}
            style={{
              flex: 1,
              height: 36,
              paddingHorizontal: 4,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Price text: crisp value when set, muted "Not set" otherwise. */}
            {(() => {
              const tpDisplayText =
                tpEnabled && sheet.chartTradeTpPrice > 0
                  ? formatBackendPrice(sheet.chartTradeTpPrice, '--', stopPriceDecimals)
                  : t('Not set');
              return (
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit={tpDisplayText.length > 9}
                  style={{
                    color: tpEnabled && sheet.chartTradeTpPrice > 0 ? textColor : textMuted,
                    fontSize: FONT_SIZE.lg,
                    fontWeight: tpEnabled && sheet.chartTradeTpPrice > 0 ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.medium,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {tpDisplayText}
                </Text>
              );
            })()}
          </Pressable>

          {/* Small "x" button that removes the take profit. Only shown when a price is set. */}
          {tpEnabled && sheet.chartTradeTpPrice > 0 ? (
            <Pressable
              disabled={protectionControlsDisabled}
              onPress={() => handlers.onToggleStopLevel?.('tp')}
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={`Clear ${t('Take Profit')}`}
              style={{
                width: 24,
                height: 36,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: protectionControlsDisabled ? 0.3 : 0.75,
              }}
            >
              <Text style={{ color: textMuted, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold }}>×</Text>
            </Pressable>
          ) : null}

          {/* Plus button for the take profit. */}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('tp', 1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Increase ${t('Take Profit')}`}
            style={{
              width: 36,
              height: 36,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.4 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>+</Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}

// Full trade sheet content in one scroll flow (the older single-piece layout; the newer layout
// splits it into a pinned header and a scrolling body, see below). Top to bottom it shows:
// - Header: the symbol name (tap to change symbol) and the SL / TP / expand buttons.
// - A sideways row of order type tabs: Market Execution (buy or sell now at the market price) and
//   the pending order types (orders that wait until the price reaches a level).
// - Volume section, live bid / ask card, trigger price (pending orders), stop limit price (stop
//   limit orders), SL / TP section, expiration, and comment.
// - Sell / Buy buttons for market orders, or a "Place ..." button for pending orders.
// - A small live tick graph of bid and ask.
function ChartTradeSheetContent({
  components,
  styles,
  isDark,
  colors,
  symbolHeader,
  sheet,
  handlers,
  tabs,
}: ChartTradeSheetContentProps) {
  // Theme colors, each with a dark-theme fallback.
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';

  // The live Sell / Buy buttons and the volume slider are passed in from the chart screen.
  const {
    LiveTradeButtons,
    ChartTradeVolumeSlider,
  } = components;

  // True when the sheet uses the MetaTrader-like layout for pending orders (slightly different
  // styles).
  const useMtPendingTradeSheetLayout = sheet.useMtPendingTradeSheetLayout;

  // Hide the Sell / Buy buttons here when the footer below the chart already shows them for a
  // market order, so they do not appear twice.
  const shouldShowMarketExecutionButtons = shouldShowChartTradeSheetMarketExecutionButtons({
    chartTradeOrderType: sheet.chartTradeOrderType,
    showInlineFooterWhileSheetOpen: !!sheet.showInlineFooterWhileSheetOpen,
  });

  // True when the SL / TP values belong to an open position, not to the new order.
  const stopsTargetExistingPosition = !!sheet.chartStopsTargetExistingPosition;

  // The "Place" button is off when the broker cannot place pending orders, or the parent says the
  // order is not ready (for example a wrong price).
  const disablePendingTradePlaceButton =
    isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) || sheet.disablePendingTradePlaceButton;

  // How much one minus / plus tap moves a price. Use the symbol's tick size; if missing, ten
  // points; if that is missing too, 0.01. A point is the smallest price change of the symbol.
  const priceStep = (sheet.chartProtectionTickSize && sheet.chartProtectionTickSize > 0)
    ? sheet.chartProtectionTickSize
    : ((sheet.chartPointSize && sheet.chartPointSize > 0) ? sheet.chartPointSize * 10 : 0.01);

  // Number of decimals the symbol's price uses. Used to round after each step.
  const priceDecimals = Math.max(0, symbolHeader.displayDecimals ?? 2);
  const priceFactor = Math.pow(10, priceDecimals);

  // Moves the pending order's trigger price one step down or up.
  const stepTriggerPrice = (direction: -1 | 1) => {
    // Do nothing while the order is being sent to the server.
    if (sheet.chartPendingOrderSubmitting) return;

    // Start from the current trigger price. If none is set yet, start from the bid price.
    const base = sheet.chartTradePrice > 0
      ? sheet.chartTradePrice
      : (sheet.chartBid > 0 ? sheet.chartBid : priceStep * 100);

    // Round the new price and never let it fall to zero or below.
    const next = Math.max(priceStep, Math.round((base + direction * priceStep) * priceFactor) / priceFactor);
    handlers.onDragPrice?.(next);
  };

  // Same as above, for the second price of a stop limit order. If it is not set yet, it starts
  // from the trigger price.
  const stepStopLimitPrice = (direction: -1 | 1) => {
    if (sheet.chartPendingOrderSubmitting) return;
    const base = sheet.chartTradeStopLimitPrice > 0
      ? sheet.chartTradeStopLimitPrice
      : (sheet.chartTradePrice > 0 ? sheet.chartTradePrice : priceStep * 100);

    const next = Math.max(priceStep, Math.round((base + direction * priceStep) * priceFactor) / priceFactor);
    handlers.onDragStopLimitPrice?.(next);
  };

  return (
    // A fragment: groups the parts without adding an extra box around them.
    <>
      {/* Header row: symbol button on the left, SL / TP / expand buttons on the right. */}
      {sheet.showChartTradeSheetHeader ? (
        <View
          style={[
            styles.chartTradeSheetHeader,
            useMtPendingTradeSheetLayout && styles.chartTradeSheetHeaderPending,
          ]}
        >
          {/* Open from the first accepted touch so the already-preloaded symbol
              picker begins moving before a normal release-based press fires. */}
          <View style={styles.chartTradeSheetSymbolBlock}>
            {/* Symbol button: shows the symbol and its full name. Tapping it opens the symbol
                picker. */}
            <Pressable
              style={styles.chartTradeSheetSymbolButton}
              hitSlop={0}
              pressRetentionOffset={0}
              onPress={handlers.onOpenSymbolPicker}

              // Fire the action as soon as the finger touches, not when it lifts, so the picker
              // opens faster.
              activateOnPressIn
              activateOnTouchStart

              // Name used when the app measures how fast this tap responds.
              latencyLabel="chart.symbolPicker.open"
              unstable_pressDelay={0}
            >
              {/* Symbol code with a small down arrow, then the long symbol name under it. */}
              <View style={styles.chartTradeSheetSymbolRow}>
                <Text style={styles.chartTradeSheetSymbolText} numberOfLines={1} ellipsizeMode="tail">
                  {symbolHeader.displaySymbol}
                </Text>
                <Ionicons name="chevron-down" size={12} color={colors.textMuted} style={{ flexShrink: 0 }} />
              </View>
              <Text style={styles.chartTradeSheetSymbolMeta} numberOfLines={1} ellipsizeMode="tail">
                {symbolHeader.symbolName}
              </Text>
            </Pressable>
          </View>

          {/* The SL, TP and expand buttons (defined at the top of this file). */}
          <ChartTradeSheetHeaderActions
            styles={styles}
            colors={colors}
            sheet={sheet}
            handlers={handlers}
          />
        </View>
      ) : null}

      {/* Order type tabs in a row that scrolls sideways. */}
      <ScrollView
        ref={tabs.scrollRef}
        horizontal

        // Allow this sideways scroll inside the sheet's own up-and-down scroll.
        nestedScrollEnabled
        directionalLockEnabled

        // Taps on a tab work even while the keyboard is open.
        keyboardShouldPersistTaps="always"
        {...(Platform.OS === 'ios' ? ({ delaysContentTouches: false } as object) : undefined)}
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        showsHorizontalScrollIndicator={false}
        style={[
          styles.chartTradeTypeTabsScroll,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsScrollPending,
        ]}
        contentContainerStyle={[
          styles.chartTradeTypeTabs,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsPending,
        ]}
      >
        {/* One tab for each order type. */}
        {CHART_ORDER_TYPES.map((option) => {
          // Is this the order type the user has chosen now.
          const active = option === sheet.chartTradeOrderType;
          const isMarketExecution = option === 'Market Execution';

          // The connected broker does not support this order type. The tab is disabled and shows a
          // lock icon.
          const isBackendLocked = isPendingOrderTypeBackendLocked(option);

          return (
            <Pressable
              key={option}
              hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
              style={[
                styles.chartTradeTypeTab,
                useMtPendingTradeSheetLayout && styles.chartTradeTypeTabPending,
                useMtPendingTradeSheetLayout && isMarketExecution && styles.chartTradeTypeTabPendingMarketExecution,
                active && styles.chartTradeTypeTabActive,
                useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabPendingActive,
                isBackendLocked && styles.chartTradeTypeTabLocked,
              ]}
              disabled={isBackendLocked}
              accessibilityRole="button"
              accessibilityLabel={isBackendLocked ? `${t(option)}. ${t('Locked')}` : t(option)}
              accessibilityState={{ selected: active, disabled: isBackendLocked }}

              // Tapping a tab switches the sheet to that order type.
              onPress={() => handlers.onSelectOrderType(option)}
              unstable_pressDelay={0}
            >
              <Text
                style={[
                  styles.chartTradeTypeTabText,
                  useMtPendingTradeSheetLayout && styles.chartTradeTypeTabTextPending,
                  useMtPendingTradeSheetLayout
                  && isMarketExecution
                  && styles.chartTradeTypeTabTextPendingMarketExecution,
                  active && styles.chartTradeTypeTabTextActive,
                  useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabTextPendingActive,

                  // The chosen pending tab is red for a sell order and blue for a buy order.
                  active && !isMarketExecution && {
                    color: getChartOrderSide(option) === 'sell' ? colors.sellPrimary : colors.blue,
                  },
                  isBackendLocked && styles.chartTradeTypeTabTextLocked,
                ]}
                numberOfLines={1}
              >
                {t(option)}
              </Text>

              {/* Small lock icon on tabs the broker does not support. */}
              {isBackendLocked ? (
                <Ionicons name="lock-closed" size={13} color={colors.textMuted} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Main body of the sheet under the tabs. */}
      <View style={[styles.chartTradeSheetBody, useMtPendingTradeSheetLayout && styles.chartTradeSheetBodyPending]}>
        {/* Volume controls (defined above). */}
        <ChartTradeVolumeSection
          ChartTradeVolumeSlider={ChartTradeVolumeSlider}
          styles={styles}
          colors={colors}
          sheet={sheet}
          handlers={handlers}
          useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
        />

        {/* Column of plain order setting rows separated by thin dividers. */}
        <View style={{ gap: 0 }}>
          {/* Live price row: bid (sell price) on the left and ask (buy price) on the right. */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              minHeight: 42,
              borderBottomWidth: 1,
              borderBottomColor: borderColor,
              paddingHorizontal: 0,
              paddingVertical: 6,
            }}
          >
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 12 }}>
              <Text style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.2 }}>{t('Bid')}</Text>
              <Text numberOfLines={1} style={{ color: textColor, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}>
                {sheet.chartBid > 0 ? formatBackendPrice(sheet.chartBid, '—', priceDecimals) : '—'}
              </Text>
            </View>

            {/* Thin divider between bid and ask. */}
            <View style={{ width: 1, height: 16, backgroundColor: borderColor }} />
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12 }}>
              <Text style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.2 }}>{t('Ask')}</Text>
              <Text numberOfLines={1} style={{ color: textColor, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}>
                {sheet.chartAsk > 0 ? formatBackendPrice(sheet.chartAsk, '—', priceDecimals) : '—'}
              </Text>
            </View>
          </View>

          {/* Trigger price row, only for pending orders: plain row with stepper box on the right. */}
          {isPendingChartOrderType(sheet.chartTradeOrderType) ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                minHeight: 48,
                paddingHorizontal: 0,
                paddingVertical: 6,
                borderBottomWidth: 1,
                borderBottomColor: borderColor,
                gap: 10,
              }}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={{ flex: 1, minWidth: 0, color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.1 }}
              >
                {t('Trigger Price')}
              </Text>

              {/* Clean borderless minus, price and plus stepper. */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  flexShrink: 0,
                  width: 176,
                  height: 36,
                  backgroundColor: 'transparent',
                }}
              >
                {/* Minus button: lowers the trigger price by one step. Off while the order is being
                    sent. */}
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepTriggerPrice(-1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Decrease ${t('Trigger Price')}`}
                  style={{
                    width: 36,
                    height: 36,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>−</Text>
                </Pressable>

                {/* The price itself. Tap it to open the fine price stepper. */}
                <Pressable
                  style={{ flex: 1, height: 34, alignItems: 'center', justifyContent: 'center' }}
                  onPress={handlers.onOpenPriceStepper}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={t('Price')}
                >
                  {/* The user can also drag up or down on the price to change it. Dragging only
                      changes the draft; nothing is sent until the user taps "Place". */}
                  <PriceDragControl
                    style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                    label={t('Price')}
                    value={sheet.chartTradePrice}
                    step={priceStep}
                    decimals={symbolHeader.displayDecimals}
                    enabled={!sheet.chartPendingOrderSubmitting}
                    onChange={handlers.onDragPrice}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={{
                        color: textColor,
                        fontSize: FONT_SIZE.base,
                        fontWeight: FONT_WEIGHT.uiSemibold,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {/* Show the chosen price, or the bid price while none is chosen, or two
                          dashes when there is no price. */}
                      {sheet.chartTradePrice > 0
                        ? formatBackendPrice(sheet.chartTradePrice, '--', priceDecimals)
                        : (sheet.chartBid > 0 ? formatBackendPrice(sheet.chartBid, '--', priceDecimals) : '--')}
                    </Text>
                  </PriceDragControl>
                </Pressable>

                {/* Plus button: raises the trigger price by one step. */}
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepTriggerPrice(1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Increase ${t('Trigger Price')}`}
                  style={{
                    width: 36,
                    height: 36,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>+</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* Stop limit price row, only for "Buy Stop Limit" and "Sell Stop Limit" orders. */}
          {sheet.isStopLimitChartOrder ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                minHeight: 48,
                paddingHorizontal: 0,
                paddingVertical: 6,
                borderBottomWidth: 1,
                borderBottomColor: borderColor,
                gap: 10,
              }}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={{ flex: 1, minWidth: 0, color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.1 }}
              >
                {t('Stop Limit Price')}
              </Text>

              {/* Clean borderless minus, price and plus stepper for Stop Limit Price. */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  flexShrink: 0,
                  width: 176,
                  height: 36,
                  backgroundColor: 'transparent',
                }}
              >
                {/* Minus button for the stop limit price. */}
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepStopLimitPrice(-1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Decrease ${t('Stop Limit Price')}`}
                  style={{
                    width: 36,
                    height: 36,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>−</Text>
                </Pressable>

                {/* The stop limit price. Tap to open its stepper, or drag up or down to change it. */}
                <Pressable
                  style={{ flex: 1, height: 36, alignItems: 'center', justifyContent: 'center' }}
                  onPress={handlers.onOpenStopLimitPriceStepper}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={t('Stop Limit Price')}
                >
                  {/* Dragging changes only the draft price; nothing is sent until "Place" is
                      tapped. */}
                  <PriceDragControl
                    style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                    label={t('Stop Limit Price')}
                    value={sheet.chartTradeStopLimitPrice}
                    step={priceStep}
                    decimals={symbolHeader.displayDecimals}
                    enabled={!sheet.chartPendingOrderSubmitting}
                    onChange={handlers.onDragStopLimitPrice}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={{
                        color: textColor,
                        fontSize: FONT_SIZE.lg,
                        fontWeight: FONT_WEIGHT.uiSemibold,
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {/* The stop limit price, or two dashes when it is not set yet. */}
                      {sheet.chartTradeStopLimitPrice > 0 ? formatBackendPrice(sheet.chartTradeStopLimitPrice, '--', priceDecimals) : '--'}
                    </Text>
                  </PriceDragControl>
                </Pressable>

                {/* Plus button for the stop limit price. */}
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepStopLimitPrice(1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Increase ${t('Stop Limit Price')}`}
                  style={{
                    width: 36,
                    height: 36,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>+</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* Position picker and the Stop Loss / Take Profit cards (defined above). */}
          <ChartTradeStopLevelsSection
            styles={styles}
            colors={colors}
            symbolHeader={symbolHeader}
            sheet={sheet}
            handlers={handlers}
            useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
          />

          {/* Expiration: how long the order stays active. Pending orders get the full expiration
              picker (plain style on the sheet). Other order types get a simple row. */}
          {sheet.showChartTradeExpiration ? (isPendingChartOrderType(sheet.chartTradeOrderType)
            ? <PendingExpirationPicker plain value={sheet.chartPendingTimeInForce ?? 'GTC'} expiry={sheet.chartPendingExpiry ?? null} onChange={handlers.onChangePendingExpiration} />
            : <Pressable style={[styles.chartTradeInfoRow, { minHeight: 44, paddingHorizontal: 0, borderBottomWidth: 1, borderBottomColor: borderColor }]} onPress={handlers.onOpenExpirationMenu}>
              <Text style={{ color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium }}>{t('Expiration')}</Text>
              <Text style={{ color: colors.blue, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium }}>{t(sheet.chartTradeExpiration)}</Text>
            </Pressable>) : null}

          {/* Comment row: a short note saved with the order (at most 31 characters). */}
          {sheet.showChartTradeComment ? (
            <View style={{ minHeight: 44, paddingHorizontal: 0, borderBottomWidth: 1, borderBottomColor: borderColor, justifyContent: 'center' }}>
              {/* While the user edits the comment here (and not in the floating editor), show a
                  text field with a check mark button. Otherwise show a simple row with the current
                  comment. */}
              {sheet.chartTradeCommentFocused && !sheet.showFloatingChartTradeCommentEditor ? (
                <View style={styles.chartTradeCommentEditorInlineRow}>
                  <View style={styles.chartTradeCommentEditorInlineInputWrap}>
                    {/* Comment text field. It gets focus at once so the keyboard opens. */}
                    <TextInput
                      ref={sheet.chartTradeCommentInputRef}
                      autoFocus
                      showSoftInputOnFocus
                      style={styles.chartTradeCommentEditorInlineInput}
                      value={sheet.chartTradeComment}
                      onChangeText={handlers.onChangeComment}
                      onBlur={handlers.onBlurComment}
                      placeholder={t('Comment')}
                      placeholderTextColor='#94A3B8'
                      maxLength={31}
                      multiline={false}
                      returnKeyType='done'
                      underlineColorAndroid='transparent'
                      onSubmitEditing={handlers.onSubmitComment}
                    />
                  </View>

                  {/* Check mark button that applies the comment and closes the keyboard. */}
                  <Pressable

                    // As soon as the finger touches, note that the user wants to save. The text
                    // field loses focus at the same moment, and this note tells the blur step that
                    // it is a save, not a cancel.
                    onPressIn={handlers.onPrepareCommentSubmit}
                    style={[
                      styles.chartTradeCommentEditorInlineSubmit,
                      !sheet.chartTradeComment.trim() && styles.chartTradeCommentEditorInlineSubmitDisabled,
                    ]}
                    hitSlop={10}
                    unstable_pressDelay={0}
                    accessibilityRole='button'
                    accessibilityLabel={t('Apply comment')}
                    onPress={handlers.onSubmitComment}
                  >
                    <Ionicons
                      name='checkmark'
                      size={16}
                      color={sheet.chartTradeComment.trim() ? colors.blue : '#94A3B8'}
                    />
                  </Pressable>
                </View>
              ) : (
                // Row with the label "Comment" and the saved text, or "Add comment" in blue when
                // there is none. Tapping it starts editing.
                <Pressable
                  style={{
                    minHeight: 42,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                  onPress={handlers.onFocusComment}
                  unstable_pressDelay={0}
                >
                  {/* "Comment" label on the left. */}
                  <Text style={{ color: textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium }}>
                    {t('Comment')}
                  </Text>

                  {/* The saved comment on the right, or a blue "Add comment" when it is empty. */}
                  <Text
                    style={{
                      color: sheet.chartTradeComment.trim() ? textColor : colors.blue,
                      fontSize: FONT_SIZE.sm,
                      fontWeight: FONT_WEIGHT.medium,
                    }}
                    numberOfLines={1}
                  >
                    {sheet.chartTradeComment.trim() || t('Add comment')}
                  </Text>
                </Pressable>
              )}
            </View>
          ) : null}
        </View>

        {/* Action buttons at the bottom: Sell / Buy for market orders, or a "Place" button for
            pending orders. */}
        {sheet.chartTradeOrderType === 'Market Execution' ? (
          shouldShowMarketExecutionButtons ? (
            // Live Sell and Buy buttons that send a market order with the chosen volume and
            // comment.
            <LiveTradeButtons

              // A new key per symbol makes React build fresh buttons when the symbol changes.
              key={`chart-trade-sheet-market-${sheet.chartSymbol}`}
              symbol={sheet.chartSymbol}
              displayDecimals={symbolHeader.displayDecimals}
              lotSize={sheet.tradeVolume}
              volumeBounds={sheet.tradeVolumeBounds}
              chartWindowPaneId={sheet.chartWindowPaneId}
              comment={sheet.chartTradeComment}

              // Send SL / TP with the new order only when they are meant for the new order (not
              // for an open position), the broker allows it, and the level is switched on.
              stopLossPrice={
                !stopsTargetExistingPosition &&
                  !sheet.newMarketOrderProtectionBackendLocked &&
                  sheet.chartTradeSlEnabled
                  ? sheet.chartTradeSlPrice
                  : undefined
              }
              takeProfitPrice={
                !stopsTargetExistingPosition &&
                  !sheet.newMarketOrderProtectionBackendLocked &&
                  sheet.chartTradeTpEnabled
                  ? sheet.chartTradeTpPrice
                  : undefined
              }

              // The symbol's price step; the buttons use it to check the SL / TP levels before
              // sending.
              pointSize={sheet.chartProtectionTickSize ?? 0}
              protectionDraftId={sheet.directMarketProtectionDraftId}
              variant='mt5-market'

              // Called with the trade result, and with each stage of the trade for the receipt
              // cards.
              onTradeResult={sheet.onTradeResult}
              onTradeQueueEvent={sheet.onTradeQueueEvent}

              // Prices to show until the buttons receive their own live prices.
              fallbackBid={sheet.chartBid}
              fallbackAsk={sheet.chartAsk}
              isDark={isDark}
              buyColor={colors.blue}
              sellColor={colors.sellPrimary}
            />
          ) : null
        ) : (
          <>
            {/* When the broker cannot place pending orders yet, explain that this is a preview
                only; otherwise show any live trigger / SL / TP validation reason inline so
                the trader always sees why Place is disabled. */}
            {isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) ? (
              <Text style={styles.chartTradeMetaText}>{t(PENDING_ORDER_PREVIEW_MESSAGE)}</Text>
            ) : sheet.chartPendingOrderValidationError ? (
              <View
                accessibilityRole="alert"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: isDark ? 'rgba(239, 68, 68, 0.34)' : 'rgba(220, 38, 38, 0.24)',
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : 'rgba(220, 38, 38, 0.07)',
                  marginBottom: 8,
                }}
              >
                <Ionicons name="warning-outline" size={16} color={colors.sellPrimary} />
                <Text
                  style={{
                    flex: 1,
                    color: colors.sellPrimary,
                    fontSize: FONT_SIZE.xs,
                    fontWeight: FONT_WEIGHT.medium,
                    lineHeight: 16,
                  }}
                >
                  {t(sheet.chartPendingOrderValidationError)}
                </Text>
              </View>
            ) : null}

            {/* "Place Buy Limit" (and so on) button paired with Cancel draft action. */}
            {typeof handlers.onCancelTradeSheet === 'function' ? (
              <View style={styles.chartTradePendingActionRow}>
                <Pressable
                  style={[
                    styles.chartTradeCancelPendingButton,
                    !!sheet.chartPendingOrderSubmitting && TF_STYLES.disabledOpacity,
                  ]}
                  onPress={sheet.chartPendingOrderSubmitting ? undefined : handlers.onCancelTradeSheet}
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={t('Cancel')}
                  accessibilityState={{ disabled: !!sheet.chartPendingOrderSubmitting }}
                >
                  <Text style={styles.chartTradeCancelPendingButtonText} numberOfLines={1}>
                    {t('Cancel')}
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.chartTradePlaceButton,
                    styles.chartTradePlaceButtonFlex,
                    disablePendingTradePlaceButton
                      ? styles.chartTradePlaceButtonDisabled
                      : { backgroundColor: sheet.chartTradeCtaColor },
                  ]}
                  onPress={disablePendingTradePlaceButton ? undefined : handlers.onSubmitPendingTrade}
                  disabled={disablePendingTradePlaceButton}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: disablePendingTradePlaceButton }}
                >
                  <Text
                    style={[
                      styles.chartTradePlaceButtonText,
                      disablePendingTradePlaceButton && styles.chartTradePlaceButtonTextDisabled,
                    ]}
                    numberOfLines={1}
                  >
                    {`${t('Place')} ${t(sheet.chartTradeOrderType)}`}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                style={[
                  styles.chartTradePlaceButton,
                  disablePendingTradePlaceButton
                    ? styles.chartTradePlaceButtonDisabled
                    : { backgroundColor: sheet.chartTradeCtaColor },
                ]}
                onPress={disablePendingTradePlaceButton ? undefined : handlers.onSubmitPendingTrade}
                disabled={disablePendingTradePlaceButton}
                accessibilityRole="button"
                accessibilityState={{ disabled: disablePendingTradePlaceButton }}
              >
                <Text
                  style={[
                    styles.chartTradePlaceButtonText,
                    disablePendingTradePlaceButton && styles.chartTradePlaceButtonTextDisabled,
                  ]}
                  numberOfLines={1}
                >
                  {`${t('Place')} ${t(sheet.chartTradeOrderType)}`}
                </Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    </>
  );
}

// Top part of the open trade sheet that stays in place while the rest scrolls. It shows the symbol
// button, the SL / TP / expand buttons, and the order type tabs. "compactForAppMenu" is a slimmer
// version (no long symbol name) used when the sheet sits in the small space of the app's bottom
// menu.
/**
 * Pinned header rendered OUTSIDE the ScrollView so it never scrolls away.
 * Contains: symbol selector + SL/TP shortcuts + order type tabs.
 */
const ChartTradeSheetPinnedHeader = React.memo(function ChartTradeSheetPinnedHeader({
  styles,
  colors,
  symbolHeader,
  sheet,
  handlers,
  tabs,
  compactForAppMenu = false,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  handlers: any;
  tabs: {
    scrollRef?: React.RefObject<ScrollView | null>;
  };
  components: TradeFeatureComponents;
  compactForAppMenu?: boolean;
}) {
  // The translate function for button texts.
  const { t } = useTranslation();

  // True when the MetaTrader-like layout for pending orders is used (slightly different styles).
  const useMtPendingTradeSheetLayout = sheet.useMtPendingTradeSheetLayout;

  return (
    // A fragment: groups the parts without adding an extra box around them.
    <>
      {/* Header row: symbol button on the left, SL / TP / expand buttons on the right. */}
      {/* Symbol header row */}
      <View
        style={[
          styles.chartTradeSheetHeader,
          useMtPendingTradeSheetLayout && styles.chartTradeSheetHeaderPending,
          compactForAppMenu && styles.chartTradeSheetHeaderCompact,
        ]}
      >
        {/* Box around the symbol button. It takes the free space, so the button itself stays small. */}
        {/* The pinned header uses the same touch-start path as the inline
            header, keeping symbol-picker response equal in both layouts. */}

        {/* Keep the flexible spacing outside the symbol's touch target. */}
        <View
          style={[
            styles.chartTradeSheetSymbolBlock,
            compactForAppMenu && styles.chartTradeSheetSymbolBlockCompact,
          ]}
        >
          {/* Symbol button. Tapping it opens the symbol picker at the first touch, for a fast
              response. */}
          <Pressable
            style={styles.chartTradeSheetSymbolButton}
            hitSlop={0}
            pressRetentionOffset={0}
            onPress={handlers.onOpenSymbolPicker}
            activateOnPressIn
            activateOnTouchStart
            latencyLabel="chart.symbolPicker.open"
            unstable_pressDelay={0}
          >
            {/* Symbol code with a small down arrow. */}
            <View style={styles.chartTradeSheetSymbolRow}>
              <Text style={styles.chartTradeSheetSymbolText} numberOfLines={1} ellipsizeMode="tail">
                {symbolHeader.displaySymbol}
              </Text>
              <Ionicons name="chevron-down" size={12} color={colors.textMuted} style={{ flexShrink: 0 }} />
            </View>

            {/* The long symbol name under the code, left out in the compact version to save height. */}
            {!compactForAppMenu ? (
              <Text style={styles.chartTradeSheetSymbolMeta} numberOfLines={1} ellipsizeMode="tail">
                {symbolHeader.symbolName}
              </Text>
            ) : null}
          </Pressable>
        </View>

        {/* The SL, TP and expand buttons. */}
        <ChartTradeSheetHeaderActions
          styles={styles}
          colors={colors}
          sheet={sheet}
          handlers={handlers}
        />
      </View>

      {/* Order type tabs in a row that scrolls sideways. Taps work even while the keyboard is open. */}
      {/* Order type tabs row */}
      <ScrollView
        ref={tabs.scrollRef}
        horizontal
        nestedScrollEnabled
        directionalLockEnabled
        keyboardShouldPersistTaps="always"
        {...(Platform.OS === 'ios' ? ({ delaysContentTouches: false } as object) : undefined)}
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        showsHorizontalScrollIndicator={false}
        style={[
          styles.chartTradeTypeTabsScroll,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsScrollPending,
        ]}
        contentContainerStyle={[
          styles.chartTradeTypeTabs,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsPending,
        ]}
      >
        {/* One tab per order type: Market Execution and the pending order types. */}
        {CHART_ORDER_TYPES.map((option) => {
          // Is this the chosen order type.
          const active = option === sheet.chartTradeOrderType;
          const isMarketExecution = option === 'Market Execution';

          // The connected broker does not support this order type, so the tab is disabled with a
          // lock icon.
          const isBackendLocked = isPendingOrderTypeBackendLocked(option);

          return (
            <Pressable
              key={option}
              hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
              style={[
                styles.chartTradeTypeTab,
                useMtPendingTradeSheetLayout && styles.chartTradeTypeTabPending,
                useMtPendingTradeSheetLayout && isMarketExecution && styles.chartTradeTypeTabPendingMarketExecution,
                active && styles.chartTradeTypeTabActive,
                useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabPendingActive,
                isBackendLocked && styles.chartTradeTypeTabLocked,
              ]}
              disabled={isBackendLocked}
              accessibilityRole="button"
              accessibilityLabel={isBackendLocked ? `${t(option)}. ${t('Locked')}` : t(option)}
              accessibilityState={{ selected: active, disabled: isBackendLocked }}

              // Tapping a tab switches the order type.
              onPress={() => handlers.onSelectOrderType(option)}
              unstable_pressDelay={0}
            >
              <Text
                style={[
                  styles.chartTradeTypeTabText,
                  useMtPendingTradeSheetLayout && styles.chartTradeTypeTabTextPending,
                  useMtPendingTradeSheetLayout
                  && isMarketExecution
                  && styles.chartTradeTypeTabTextPendingMarketExecution,
                  active && styles.chartTradeTypeTabTextActive,
                  useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabTextPendingActive,

                  // The chosen pending tab is trading red for sell orders and trading blue for buy orders.
                  active && !isMarketExecution && {
                    color: getChartOrderSide(option) === 'sell' ? '#FF5858' : '#3183FF',
                  },
                  isBackendLocked && styles.chartTradeTypeTabTextLocked,
                ]}
                numberOfLines={1}
              >
                {t(option)}
              </Text>

              {/* Lock icon for order types the broker does not support. */}
              {isBackendLocked ? (
                <Ionicons name="lock-closed" size={13} color={colors.textMuted} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </>
  );
});

// Scrolling part of the open trade sheet, under the pinned header. It holds the same cards as the
// single-piece layout: volume, bid / ask, trigger price, stop limit price, SL / TP, expiration,
// comment, then the Sell / Buy or "Place" button, and the live tick graph.
/**
 * Body content rendered INSIDE the ScrollView — everything below symbol header and tabs.
 */
function ChartTradeSheetBody({
  components,
  styles,
  isDark,
  colors,
  symbolHeader,
  sheet,
  handlers,
  bodyActive = true,
}: {
  components: TradeFeatureComponents;
  styles: any;
  isDark: boolean;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  handlers: any;
  bodyActive?: boolean;
}) {
  // Read the color theme and pick the passed-in components.
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const {
    LiveTradeButtons,
    ChartTradeVolumeSlider,
  } = components;

  // Theme colors, each with a dark-theme fallback.
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';

  // True when the MetaTrader-like layout for pending orders is used.
  const useMtPendingTradeSheetLayout = sheet.useMtPendingTradeSheetLayout;

  // Hide the Sell / Buy buttons here when the footer below the chart already shows them.
  const shouldShowMarketExecutionButtons = shouldShowChartTradeSheetMarketExecutionButtons({
    chartTradeOrderType: sheet.chartTradeOrderType,
    showInlineFooterWhileSheetOpen: !!sheet.showInlineFooterWhileSheetOpen,
  });

  // True when SL / TP belong to an open position, not to the new order.
  const stopsTargetExistingPosition = !!sheet.chartStopsTargetExistingPosition;

  // "Place" is off when the broker cannot place pending orders or the order is not ready.
  const disablePendingTradePlaceButton =
    isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) || sheet.disablePendingTradePlaceButton;

  // How much one minus / plus tap moves a price: the symbol's tick size, else ten points, else
  // 0.01.
  const priceStep = sheet.chartProtectionTickSize ?? (sheet.chartPointSize > 0 ? sheet.chartPointSize * 10 : 0.01);

  // Number of decimals the symbol's price uses (2 if unknown).
  const decimals = Number.isFinite(symbolHeader.displayDecimals) ? symbolHeader.displayDecimals : 2;

  // Moves the trigger price one step down or up. Starts from the bid price when no price is set,
  // rounds to the symbol's decimals, and never goes below one step.
  const stepTriggerPrice = (dir: -1 | 1) => {
    const base = sheet.chartTradePrice > 0 ? sheet.chartTradePrice : (sheet.chartBid > 0 ? sheet.chartBid : priceStep * 100);
    const next = Number((Math.max(priceStep, base + dir * priceStep)).toFixed(decimals));
    handlers.onDragPrice?.(next);
  };

  // Same for the stop limit price. Starts from the trigger price when it is not set yet.
  const stepStopLimitPrice = (dir: -1 | 1) => {
    const base = sheet.chartTradeStopLimitPrice > 0 ? sheet.chartTradeStopLimitPrice : (sheet.chartTradePrice > 0 ? sheet.chartTradePrice : priceStep * 100);
    const next = Number((Math.max(priceStep, base + dir * priceStep)).toFixed(decimals));
    handlers.onDragStopLimitPrice?.(next);
  };

  return (
    // Body column: plain parameter rows grouped cleanly above the primary action buttons.
    <View style={[styles.chartTradeSheetBody, useMtPendingTradeSheetLayout && styles.chartTradeSheetBodyPending]}>
      <View style={TF_STYLES.spacedCards}>
        {/* Volume controls. */}
        <ChartTradeVolumeSection
          ChartTradeVolumeSlider={ChartTradeVolumeSlider}
          styles={styles}
          colors={colors}
          sheet={sheet}
          handlers={handlers}
          useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
        />

        {/* Live price row: isolated subscriber so ticks repaint only Bid/Ask without portal invalidation. */}
        <ChartTradeLiveBidAskRow
          symbol={sheet.chartSymbol ?? symbolHeader.displaySymbol ?? ''}
          active={bodyActive}
          fallbackBid={sheet.chartBid || symbolHeader.chartBid || 0}
          fallbackAsk={sheet.chartAsk || symbolHeader.chartAsk || 0}
          decimals={decimals}
          borderColor={borderColor}
          textColor={textColor}
          textMuted={textMuted}
        />

        {/* Trigger price row, only for pending orders. */}
        {isPendingChartOrderType(sheet.chartTradeOrderType) ? (
          <View
            style={[
              TF_STYLES.paramRowCardBase,
              { borderBottomColor: borderColor },
            ]}
          >
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[TF_STYLES.labelMdTextBase, { color: textColor }]}
            >
              {t('Trigger Price')}
            </Text>

            {/* Clean borderless minus, price and plus stepper. */}
            <View style={TF_STYLES.stepperBoxBase}>
              {/* Minus button. Off while the order is being sent. */}
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepTriggerPrice(-1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Decrease ${t('Trigger Price')}`}
                style={TF_STYLES.stepperBtnLeftBase}
              >
                <Text style={[TF_STYLES.stepperSignTextBase, { color: textSub }]}>−</Text>
              </Pressable>

              {/* The price. Tap to open the price stepper. */}
              <Pressable
                style={TF_STYLES.flexCenterH34}
                onPress={handlers.onOpenPriceStepper}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={t('Price')}
              >
                {/* Drag up or down on the price to change it. This changes only the draft, not a
                    live order. */}
                <PriceDragControl
                  style={TF_STYLES.flexCenter}
                  label={t('Price')}
                  value={sheet.chartTradePrice}
                  step={priceStep}
                  decimals={decimals}
                  enabled={!sheet.chartPendingOrderSubmitting}
                  onChange={handlers.onDragPrice}
                >
                  {(() => {
                    const triggerPriceText =
                      sheet.chartTradePrice > 0
                        ? formatBackendPrice(sheet.chartTradePrice, '--', decimals)
                        : (sheet.chartBid > 0 ? formatBackendPrice(sheet.chartBid, '--', decimals) : '--');
                    return (
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit={triggerPriceText.length > 9}
                        style={[TF_STYLES.tabularBaseTextBase, { fontSize: FONT_SIZE.lg, color: textColor }]}
                      >
                        {triggerPriceText}
                      </Text>
                    );
                  })()}
                </PriceDragControl>
              </Pressable>

              {/* Plus button. */}
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepTriggerPrice(1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Increase ${t('Trigger Price')}`}
                style={TF_STYLES.stepperBtnRightBase}
              >
                <Text style={[TF_STYLES.stepperSignTextBase, { color: textSub }]}>+</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Stop limit price row, only for stop limit orders. */}
        {sheet.isStopLimitChartOrder ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 50,
              paddingHorizontal: 0,
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderBottomColor: borderColor,
              gap: 10,
            }}
          >
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={{ flex: 1, minWidth: 0, color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.1 }}
            >
              {t('Stop Limit Price')}
            </Text>

            {/* Clean borderless minus, price and plus stepper. */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                flexShrink: 0,
                width: 176,
                height: 36,
                backgroundColor: 'transparent',
              }}
            >
              {/* Minus button for the stop limit price. */}
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepStopLimitPrice(-1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Decrease ${t('Stop Limit Price')}`}
                style={{
                  width: 36,
                  height: 36,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>−</Text>
              </Pressable>

              {/* The stop limit price. Tap to open its stepper, or drag to change it. */}
              <Pressable
                style={{ flex: 1, height: 36, alignItems: 'center', justifyContent: 'center' }}
                onPress={handlers.onOpenStopLimitPriceStepper}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={t('Stop Limit Price')}
              >
                {/* Dragging changes only the draft price; nothing is sent until "Place" is tapped. */}
                <PriceDragControl
                  style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                  label={t('Stop Limit Price')}
                  value={sheet.chartTradeStopLimitPrice}
                  step={priceStep}
                  decimals={decimals}
                  enabled={!sheet.chartPendingOrderSubmitting}
                  onChange={handlers.onDragStopLimitPrice}
                >
                  {(() => {
                    const stopLimitPriceText =
                      sheet.chartTradeStopLimitPrice > 0
                        ? formatBackendPrice(sheet.chartTradeStopLimitPrice, '--', decimals)
                        : '--';
                    return (
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit={stopLimitPriceText.length > 9}
                        style={{
                          color: textColor,
                          fontSize: FONT_SIZE.lg,
                          fontWeight: FONT_WEIGHT.uiSemibold,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {stopLimitPriceText}
                      </Text>
                    );
                  })()}
                </PriceDragControl>
              </Pressable>

              {/* Plus button for the stop limit price. */}
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepStopLimitPrice(1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Increase ${t('Stop Limit Price')}`}
                style={{
                  width: 36,
                  height: 36,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium, lineHeight: 20 }}>+</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Position picker and the Stop Loss / Take Profit cards. */}
        <ChartTradeStopLevelsSection
          styles={styles}
          colors={colors}
          symbolHeader={symbolHeader}
          sheet={sheet}
          handlers={handlers}
          useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
        />

        {/* Expiration: the full picker for pending orders (plain style on the sheet), or a simple row
            otherwise. */}
        {sheet.showChartTradeExpiration ? (isPendingChartOrderType(sheet.chartTradeOrderType) ? (
          // Lets the user choose how long a pending order stays: GTC (good till cancelled), today
          // only, or until a chosen date and time.
          <PendingExpirationPicker
            plain
            value={sheet.chartPendingTimeInForce ?? 'GTC'}
            expiry={sheet.chartPendingExpiry ?? null}
            onChange={handlers.onChangePendingExpiration}
          />
        ) : (
          // Simple "Expiration" row with the current choice. Tapping opens the expiration menu.
          <Pressable
            style={[styles.chartTradeInfoRow, { minHeight: 44, paddingHorizontal: 0, borderBottomWidth: 1, borderBottomColor: borderColor }]}
            onPress={handlers.onOpenExpirationMenu}
          >
            <Text style={{ color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium }}>{t('Expiration')}</Text>
            <Text style={{ color: textSub, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium }}>{t(sheet.chartTradeExpiration)}</Text>
          </Pressable>
        )) : null}

        {/* Comment row (a short note saved with the order, at most 31 characters). */}
        {sheet.showChartTradeComment ? (
          <View style={{ minHeight: 46, paddingHorizontal: 0, justifyContent: 'center' }}>
            {/* While editing here, show a text field and a check mark. Otherwise show the saved
                comment row. */}
            {sheet.chartTradeCommentFocused && !sheet.showFloatingChartTradeCommentEditor ? (
              <View style={styles.chartTradeCommentEditorInlineRow}>
                <View style={styles.chartTradeCommentEditorInlineInputWrap}>
                  {/* Comment text field. It gets focus at once so the keyboard opens. */}
                  <TextInput
                    ref={sheet.chartTradeCommentInputRef}
                    autoFocus
                    showSoftInputOnFocus
                    style={styles.chartTradeCommentEditorInlineInput}
                    value={sheet.chartTradeComment}
                    onChangeText={handlers.onChangeComment}
                    onBlur={handlers.onBlurComment}
                    placeholder={t('Comment')}
                    placeholderTextColor='#94A3B8'
                    maxLength={31}
                    multiline={false}
                    returnKeyType='done'
                    underlineColorAndroid='transparent'
                    onSubmitEditing={handlers.onSubmitComment}
                  />
                </View>

                {/* Check mark button that applies the comment and closes the keyboard. */}
                <Pressable

                  // Note the save at the first touch, so the blur that follows is treated as a
                  // save, not a cancel.
                  onPressIn={handlers.onPrepareCommentSubmit}
                  style={[
                    styles.chartTradeCommentEditorInlineSubmit,
                    !sheet.chartTradeComment.trim() && styles.chartTradeCommentEditorInlineSubmitDisabled,
                  ]}
                  hitSlop={10}
                  unstable_pressDelay={0}
                  accessibilityRole='button'
                  accessibilityLabel={t('Apply comment')}
                  onPress={handlers.onSubmitComment}
                >
                  <Ionicons
                    name='checkmark'
                    size={16}
                    color={sheet.chartTradeComment.trim() ? colors.blue : '#94A3B8'}
                  />
                </Pressable>
              </View>
            ) : (
              // Row with "Comment" and the saved text, or "Add comment" in blue. Tapping starts
              // editing.
              <Pressable
                style={{
                  minHeight: 42,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
                onPress={handlers.onFocusComment}
                unstable_pressDelay={0}
              >
                {/* "Comment" label on the left. */}
                <Text style={{ color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.1 }}>
                  {t('Comment')}
                </Text>

                {/* The saved comment on the right, or a blue "Add comment" when it is empty. */}
                <Text
                  style={{
                    color: sheet.chartTradeComment.trim() ? textColor : colors.blue,
                    fontSize: FONT_SIZE.sm,
                    fontWeight: FONT_WEIGHT.medium,
                  }}
                  numberOfLines={1}
                >
                  {sheet.chartTradeComment.trim() || t('Add comment')}
                </Text>
              </Pressable>
            )}
          </View>
        ) : null}
      </View>

      {/* Bottom action: Sell / Buy for market orders, "Place ..." for pending orders. */}
      {sheet.chartTradeOrderType === 'Market Execution' ? (
        shouldShowMarketExecutionButtons ? (
          // Live Sell and Buy buttons. A new key per symbol gives fresh buttons when the symbol
          // changes.
          <LiveTradeButtons
            key={`chart-trade-sheet-market-${sheet.chartSymbol}`}
            symbol={sheet.chartSymbol}
            displayDecimals={symbolHeader.displayDecimals}
            lotSize={sheet.tradeVolume}
            volumeBounds={sheet.tradeVolumeBounds}
            chartWindowPaneId={sheet.chartWindowPaneId}
            comment={sheet.chartTradeComment}
            active={bodyActive}

            // Send SL / TP with the new order only when they belong to the new order, the broker
            // allows it, and the level is switched on.
            stopLossPrice={
              !stopsTargetExistingPosition &&
                !sheet.newMarketOrderProtectionBackendLocked &&
                sheet.chartTradeSlEnabled
                ? sheet.chartTradeSlPrice
                : undefined
            }
            takeProfitPrice={
              !stopsTargetExistingPosition &&
                !sheet.newMarketOrderProtectionBackendLocked &&
                sheet.chartTradeTpEnabled
                ? sheet.chartTradeTpPrice
                : undefined
            }

            // The symbol's price step; the buttons use it to check the SL / TP levels before
            // sending.
            pointSize={sheet.chartProtectionTickSize ?? 0}
            protectionDraftId={sheet.directMarketProtectionDraftId}
            variant='mt5-market'

            // Called with the trade result, and with each stage of the trade for the receipt
            // cards.
            onTradeResult={sheet.onTradeResult}
            onTradeQueueEvent={sheet.onTradeQueueEvent}
            fallbackBid={sheet.chartBid}
            fallbackAsk={sheet.chartAsk}
            isDark={isDark}
            buyColor={colors.blue}
            sellColor={colors.sellPrimary}
          />
        ) : null
      ) : (
        <>
          {/* Explain that pending orders are preview only when the broker cannot place them yet,
              or show any live trigger / SL / TP validation reason inline above Place. */}
          {isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) ? (
            <Text style={styles.chartTradeMetaText}>{t(PENDING_ORDER_PREVIEW_MESSAGE)}</Text>
          ) : sheet.chartPendingOrderValidationError ? (
            <View
              accessibilityRole="alert"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: isDark ? 'rgba(239, 68, 68, 0.34)' : 'rgba(220, 38, 38, 0.24)',
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : 'rgba(220, 38, 38, 0.07)',
                marginBottom: 8,
              }}
            >
              <Ionicons name="warning-outline" size={16} color={colors.sellPrimary} />
              <Text
                style={{
                  flex: 1,
                  color: colors.sellPrimary,
                  fontSize: FONT_SIZE.xs,
                  fontWeight: FONT_WEIGHT.medium,
                  lineHeight: 16,
                }}
              >
                {t(sheet.chartPendingOrderValidationError)}
              </Text>
            </View>
          ) : null}

          {/* "Place Buy Limit" (and so on) button paired with Cancel draft action. */}
          {typeof handlers.onCancelTradeSheet === 'function' ? (
            <View style={styles.chartTradePendingActionRow}>
              <Pressable
                style={[
                  styles.chartTradeCancelPendingButton,
                  !!sheet.chartPendingOrderSubmitting && TF_STYLES.disabledOpacity,
                ]}
                onPress={sheet.chartPendingOrderSubmitting ? undefined : handlers.onCancelTradeSheet}
                disabled={!!sheet.chartPendingOrderSubmitting}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={t('Cancel')}
                accessibilityState={{ disabled: !!sheet.chartPendingOrderSubmitting }}
              >
                <Text style={styles.chartTradeCancelPendingButtonText} numberOfLines={1}>
                  {t('Cancel')}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.chartTradePlaceButton,
                  styles.chartTradePlaceButtonFlex,
                  disablePendingTradePlaceButton
                    ? styles.chartTradePlaceButtonDisabled
                    : { backgroundColor: sheet.chartTradeCtaColor },
                ]}
                onPress={disablePendingTradePlaceButton ? undefined : handlers.onSubmitPendingTrade}
                disabled={disablePendingTradePlaceButton}
                accessibilityRole="button"
                accessibilityState={{ disabled: disablePendingTradePlaceButton }}
              >
                <Text
                  style={[
                    styles.chartTradePlaceButtonText,
                    disablePendingTradePlaceButton && styles.chartTradePlaceButtonTextDisabled,
                  ]}
                  numberOfLines={1}
                >
                  {`${t('Place')} ${t(sheet.chartTradeOrderType)}`}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              style={[
                styles.chartTradePlaceButton,
                disablePendingTradePlaceButton
                  ? styles.chartTradePlaceButtonDisabled
                  : { backgroundColor: sheet.chartTradeCtaColor },
              ]}
              onPress={disablePendingTradePlaceButton ? undefined : handlers.onSubmitPendingTrade}
              disabled={disablePendingTradePlaceButton}
              accessibilityRole="button"
              accessibilityState={{ disabled: disablePendingTradePlaceButton }}
            >
              <Text
                style={[
                  styles.chartTradePlaceButtonText,
                  disablePendingTradePlaceButton && styles.chartTradePlaceButtonTextDisabled,
                ]}
                numberOfLines={1}
              >
                {`${t('Place')} ${t(sheet.chartTradeOrderType)}`}
              </Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

// The thin grab handle at the very top of the sheet. Tapping it opens or shrinks the sheet.
// Dragging is handled by the gesture wrapper around it in the overlay layer.
const ChartTradeSheetDragHeader = React.memo(function ChartTradeSheetDragHeader({
  styles,
  sheet,
  handlers,
  compactForAppMenu = false,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  sheet: any;
  handlers: any;
  compactForAppMenu?: boolean;
}) {
  // No handle while the sheet is hidden.
  if (!shouldShowChartTradeSheetHandle({ chartTradeSheetMode: sheet.chartTradeSheetMode })) {
    return null;
  }

  return (
    // Area around the handle (its size changes for the pending layout and the compact version).
    <View
      style={[
        styles.chartTradeSheetDragRegion,
        sheet.useMtPendingTradeSheetLayout && styles.chartTradeSheetDragRegionPending,
        compactForAppMenu && styles.chartTradeSheetDragRegionCompact,
      ]}
    >
      {/* Tap target around the handle bar. */}
      <Pressable
        style={[
          styles.chartTradeSheetHandleWrap,
          compactForAppMenu && styles.chartTradeSheetHandleWrapCompact,
        ]}
        onPress={handlers.onToggleSheetMode}
        unstable_pressDelay={0}
      >
        {/* The small rounded handle bar itself. */}
        <View
          style={[
            styles.chartTradeSheetHandle,
            compactForAppMenu && styles.chartTradeSheetHandleCompact,
          ]}
        />
      </Pressable>
    </View>
  );
});

// Props for the overlay layer. "sheet" holds the sheet values, "footer" holds the values of the
// Sell / Lot / Buy row and the keyboard, "handlers" holds the actions.
type ChartTradeOverlayLayerProps = {
  components: TradeFeatureComponents;
  styles: any;
  isDark: boolean;
  colors: {
    blue: string;
    textMuted: string;
    sellPrimary: string;
  };
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  footer: any;
  handlers: any;
};

// O(1) custom memo comparator so tick-frequency renders of ChartScreenInner bail out of the
// 3,200-line ChartTradeOverlayLayer whenever the memoized prop bags and sheet token are unchanged.
function areChartTradeOverlayLayerPropsEqual(
  prev: ChartTradeOverlayLayerProps,
  next: ChartTradeOverlayLayerProps,
): boolean {
  if (
    prev.components !== next.components ||
    prev.styles !== next.styles ||
    prev.isDark !== next.isDark ||
    prev.colors !== next.colors ||
    prev.symbolHeader !== next.symbolHeader ||
    prev.footer !== next.footer ||
    prev.handlers !== next.handlers
  ) {
    return false;
  }
  if (prev.sheet === next.sheet) return true;
  if (!prev.sheet || !next.sheet) return false;
  if (
    prev.sheet.__memoToken !== undefined &&
    prev.sheet.__memoToken === next.sheet.__memoToken
  ) {
    return (
      prev.sheet.showHiddenInlineTradeSheet === next.sheet.showHiddenInlineTradeSheet &&
      prev.sheet.mountChartTradeSheet === next.sheet.mountChartTradeSheet
    );
  }
  return false;
}

// The trade sheet that slides over the chart, plus the floating trade row and the lot picker. The
// sheet has three modes: hidden, collapsed (only handle and header) and expanded (full body). When
// the "portal" is on, the sheet is drawn above the app's bottom tab bar instead of inside the
// chart area.
export const ChartTradeOverlayLayer = React.memo(function ChartTradeOverlayLayer({
  components,
  styles,
  isDark,
  colors,
  symbolHeader,
  sheet,
  footer,
  handlers,
}: ChartTradeOverlayLayerProps) {
  // Stable scroll callback so ScrollView props do not churn on every sheet update.
  const handleTradeSheetScroll = React.useCallback(
    (event: any) => {
      handlers.onTradeSheetScroll(event.nativeEvent.contentOffset.y);
    },
    [handlers],
  );

  // Pause background iOS quote store bursts while scrolling inside the expanded trade sheet.
  const iosScrollPauseHandlers =
    typeof useIosScrollPauseHandlers === 'function'
      ? useIosScrollPauseHandlers({ settleMs: 48 })
      : undefined;

  // The live Sell / Buy buttons and the lot picker come from the chart screen.
  const {
    LiveTradeButtons,
    ChartFooterLotPicker,
  } = components;

  // Whether the Sell / Lot / Buy row should stay docked while the sheet is open.
  const showInlineFooterDock = !!sheet.showInlineFooterDockWhileSheetOpen;

  // Build the sheet while the chart screen is focused, even when it is not shown yet. Then a tap
  // on SL / TP can show it at once, with no build delay. Retain once warmed so rapid tab switches
  // away from and back to Chart never delete and recreate 33+ native views on every visit, while
  // still releasing the retained tree if low-RAM iOS/Android memory pressure evicts the portal.
  const mountTradeSheet = !!(sheet.mountChartTradeSheet || sheet.showChartTradeSheet);
  const retainedTradeSheetRef = React.useRef(mountTradeSheet);
  if (mountTradeSheet) {
    retainedTradeSheetRef.current = true;
  } else if (sheet.chartTradeSheetPortalEnabled && !sheet.chartTradeSheetPortalKeepMounted) {
    retainedTradeSheetRef.current = false;
  }
  const keepTradeSheetMounted = mountTradeSheet || retainedTradeSheetRef.current;

  // The scrolling body is active when expanded. On iOS, pre-warm the body once during idle time
  // after Chart focuses and keep it retained across open/close cycles (zero UIKit view mount/unmount
  // churn on tap or upward drag; live quote hooks inside the body stay inactive while hidden).
  // On Android, keep the 220ms post-slide pre-warm and unmount immediately on hide so no dormant
  // Android EditText exists while hidden (`RTX5-MOBILE-2M`).
  const showSheetBody = shouldRenderChartTradeSheetBody({
    chartTradeSheetMode: sheet.chartTradeSheetMode,
  });
  const [bodyPrewarmed, setBodyPrewarmed] = React.useState(false);
  React.useEffect(() => {
    if (Platform.OS === 'ios') {
      if (!keepTradeSheetMounted) {
        setBodyPrewarmed(false);
        return undefined;
      }
      if (bodyPrewarmed) {
        return undefined;
      }
      if (showSheetBody || (sheet.chartTradeSheetDragRevealEpoch ?? 0) > 0) {
        setBodyPrewarmed(true);
        return undefined;
      }
      const delayMs = sheet.showChartTradeSheet ? 180 : 450;
      const timer = setTimeout(() => {
        setBodyPrewarmed(true);
      }, delayMs);
      return () => clearTimeout(timer);
    }

    if (!sheet.showChartTradeSheet) {
      setBodyPrewarmed(false);
      return undefined;
    }
    if (showSheetBody || (sheet.chartTradeSheetDragRevealEpoch ?? 0) > 0) {
      setBodyPrewarmed(true);
      return undefined;
    }
    const timer = setTimeout(() => {
      setBodyPrewarmed(true);
    }, 220);
    return () => clearTimeout(timer);
  }, [bodyPrewarmed, keepTradeSheetMounted, sheet.chartTradeSheetDragRevealEpoch, sheet.showChartTradeSheet, showSheetBody]);
  const shouldMountSheetBody = showSheetBody || (!!sheet.showChartTradeSheet && bodyPrewarmed) || (Platform.OS === 'ios' && bodyPrewarmed && keepTradeSheetMounted);
  const sheetBodyLiveActive = !!sheet.showChartTradeSheet && (showSheetBody || (sheet.chartTradeSheetDragRevealEpoch ?? 0) > 0);

  // Use the slim header when the collapsed sheet sits in the bottom menu space (portal on).
  const compactForAppMenu =
    !!sheet.chartTradeSheetPortalEnabled && sheet.chartTradeSheetMode === 'collapsed';

  // The sheet frame always gets its full height. The animation then slides it down to show only
  // the collapsed part, so the header and tabs are never cut off.
  // Full max height + translateY for every mode (hidden/collapsed/expanded).
  // Using only the collapsed height without transform clipped the pinned header
  // and order-type tabs so SL/TP looked empty after open.
  const chartTradeSheetFrameHeight = Math.max(
    Number(sheet.chartTradeSheetMaxHeight) || 0,
    Number(sheet.chartTradeSheetCollapsedHeight) || 0,
    resolveChartTradeSheetFrameHeight({
      chartTradeSheetMode: sheet.chartTradeSheetMode,
      collapsedHeight: sheet.chartTradeSheetCollapsedHeight,
      maxHeight: sheet.chartTradeSheetMaxHeight,
    }),
  );

  // Build the floating Sell / Lot / Buy row when it is needed, and show it when it is really
  // visible (for example once the keyboard has moved up).
  const showTradeFooterDock = showInlineFooterDock || footer.showFloatingFooterTradeRow;
  const tradeFooterDockVisible = showInlineFooterDock || footer.floatingFooterTradeRowVisible;

  // On Android, while the user types a lot size in the floating row, keep a small fixed gap at the
  // bottom.
  const isAndroidFloatingFooterLotEditor =
    Platform.OS === 'android' &&
    footer.footerLotEditorFocused &&
    footer.showFloatingFooterTradeRow;

  // Backup bottom position, used only if the helper below returns a bad number.
  const fallbackTradeFooterDockBottom = isAndroidFloatingFooterLotEditor
    ? FOOTER_TRADE_DOCK_ANDROID_BOTTOM_SAFE_GAP
    : footer.footerTradeRowKeyboardOffset;

  // Work out how high the floating trade row must sit so the keyboard does not cover it. The
  // helper handles the different keyboard behavior of Android and iOS.
  const resolvedTradeFooterDockBottom = resolveFooterTradeDockBottom({
    platform: Platform.OS,
    footerLotEditorFocused: !!footer.footerLotEditorFocused,
    showFloatingFooterTradeRow: !!footer.showFloatingFooterTradeRow,
    showInlineFooterDock,
    footerTradeRowKeyboardOffset: footer.footerTradeRowKeyboardOffset,
    keyboardVisibleHeight: footer.keyboardVisibleHeight,
    keyboardResizesHost: footer.keyboardResizesHost,
    footerKeyboardAvoidanceOffset: footer.footerKeyboardAvoidanceOffset,
    androidFocusedLotEditorBottomGap: FOOTER_TRADE_DOCK_ANDROID_BOTTOM_SAFE_GAP,
  });

  // Use the helper's answer when it is a real number, else the backup.
  const tradeFooterDockBottom = Number.isFinite(resolvedTradeFooterDockBottom)
    ? resolvedTradeFooterDockBottom
    : fallbackTradeFooterDockBottom;

  // Optional space the parent asks to keep free under the sheet. Zero when not given.
  const tradeSheetBottomInset =
    Number.isFinite(sheet.chartTradeSheetBottomInset) && sheet.chartTradeSheetBottomInset > 0
      ? sheet.chartTradeSheetBottomInset
      : 0;

  // Optional bottom reservation for callers that deliberately keep a footer
  // visible.
  const tradeSheetFrameBottom = tradeSheetBottomInset;

  const sheetBodyScrollView = shouldMountSheetBody ? (
    <ScrollView
      pointerEvents={showSheetBody ? 'auto' : 'none'}
      accessibilityElementsHidden={Platform.OS === 'ios' ? !showSheetBody : undefined}
      importantForAccessibility={showSheetBody ? 'auto' : 'no-hide-descendants'}

      // On iOS, a finger that starts on a button can still scroll the list.
      canCancelContentTouches={Platform.OS === 'ios'}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}

      // Lets the chart screen scroll the body, for example to a field above the
      // keyboard.
      ref={sheet.chartTradeSheetScrollRef}
      style={styles.chartTradeSheetContentScroll}
      contentContainerStyle={[
        styles.chartTradeSheetContent,

        // Extra space at the end, so the last card is not hidden under the system bar
        // or keyboard.
        { paddingBottom: sheet.chartTradeSheetContentBottomPadding },
      ]}
      nestedScrollEnabled

      // Smooth native scrolling: allow light bounce on iOS, keep
      // Android overscroll off, and avoid thrashing on every frame.
      bounces={Platform.OS === 'ios'}
      alwaysBounceVertical={false}
      overScrollMode="never"
      decelerationRate="normal"

      // Android Fabric: never detach off-screen subviews here. The clipping
      // state in ReactViewGroup.updateClippingToRect desyncs when children
      // mount/mutate dynamically and crashes SurfaceMountingManager.addViewAt;
      // windowSize already bounds how many rows stay mounted.
      removeClippedSubviews={false}
      showsVerticalScrollIndicator={false}

      // Taps work while the keyboard is open.
      keyboardShouldPersistTaps="always"

      // Scrolling closes the keyboard, except while the user types a comment.
      keyboardDismissMode={sheet.chartTradeCommentFocused ? 'none' : Platform.OS === 'ios' ? 'interactive' : 'on-drag'}

      // 16ms is enough for offset bookkeeping; lower values force
      // JS scroll events every frame and make the sheet feel sticky.
      scrollEventThrottle={32}
      onScrollBeginDrag={iosScrollPauseHandlers?.onScrollBeginDrag}
      onScrollEndDrag={iosScrollPauseHandlers?.onScrollEndDrag}
      onMomentumScrollBegin={iosScrollPauseHandlers?.onMomentumScrollBegin}
      onMomentumScrollEnd={iosScrollPauseHandlers?.onMomentumScrollEnd}

      // Keep the Comment editor and apply checkmark scrolled cleanly above the
      // keyboard the moment bottom keyboard padding expands on Android or iOS.
      onContentSizeChange={() => {
        if (sheet.chartTradeCommentFocused) {
          handlers.onCommentContentSizeChange?.();
        }
      }}

      // Tell the chart screen how far the body is scrolled.
      onScroll={handleTradeSheetScroll}
    >
      {/* The scrolling body with all order cards. */}
      <ChartTradeSheetBody
        components={components}
        styles={styles}
        isDark={isDark}
        colors={colors}
        symbolHeader={symbolHeader}
        sheet={sheet}
        handlers={handlers}
        bodyActive={sheetBodyLiveActive}
      />
    </ScrollView>
  ) : null;

  return (
    // A fragment: groups the parts without adding an extra box around them.
    <>
      {/* The portal draws the sheet in a layer above the bottom tab bar when it is enabled;
          otherwise the sheet is drawn right here. The chart screen gives the top and bottom limits. */}
      <ChartTradeSheetPortal
        enabled={!!sheet.chartTradeSheetPortalEnabled}
        keepMounted={!!sheet.chartTradeSheetPortalKeepMounted}
        visible={!!sheet.chartTradeSheetPortalVisible}
        top={sheet.chartTradeSheetPortalTop}
        bottom={sheet.chartTradeSheetPortalBottom}
        prewarmKey={Platform.OS === 'ios' ? bodyPrewarmed : false}
      >
        {/* The sheet itself. */}
        {keepTradeSheetMounted ? (
          // Full-size layer for the sheet. While the sheet is closed it stays built but invisible:
          // no touches, opacity zero, and hidden from screen readers.
          <View
            pointerEvents={sheet.showChartTradeSheet ? 'box-none' : 'none'}
            accessibilityElementsHidden={Platform.OS === 'ios' ? !sheet.showChartTradeSheet : undefined}
            importantForAccessibility={sheet.showChartTradeSheet ? 'auto' : 'no-hide-descendants'}
            needsOffscreenAlphaCompositing={false}
            style={[
              styles.chartTradeSheetLayer,
              { opacity: sheet.showChartTradeSheet ? 1 : 0 },

              // While the keyboard is open the parent may give a fixed height, so the layer does not
              // shrink when Android resizes the window.
              sheet.chartTradeSheetFrozenLayerHeight > 0 && { height: sheet.chartTradeSheetFrozenLayerHeight },
            ]}
          >
            {/* Animated frame of the sheet. Its slide position comes from the chart screen's
              animation, which moves it between hidden, collapsed and expanded. */}
            <ChartAnimatedView
              style={[
                styles.chartTradeSheetFrame,
                styles.chartTradeSheetOverlayFrame,
                { height: chartTradeSheetFrameHeight },
                tradeSheetFrameBottom > 0 && { bottom: tradeSheetFrameBottom },

                // Always drive translateY — skipping it in collapsed mode left the
                // sheet at the wrong offset and clipped handle/header/tabs.
                sheet.chartTradeSheetAnimatedStyle,
              ]}
            >
              {/* The sheet card (rounded panel with background). */}
              <View

                // Keep this view as a real native view so gestures and measuring work on it.
                collapsable={false}
                style={[
                  styles.chartTradeSheet,
                  styles.chartTradeSheetInline,
                  styles.chartTradeSheetInlineFloating,
                  sheet.useMtPendingTradeSheetLayout && styles.chartTradeSheetPending,
                  Platform.OS === 'ios' && compactForAppMenu && sheet.chartTradeSheetIosCollapsedBottomInset > 0
                    ? { paddingBottom: sheet.chartTradeSheetIosCollapsedBottomInset }
                    : undefined,
                ]}
              >
                {/* Top part: drag handle and pinned header. Only expand to fill the sheet when the
                  body ScrollView is not mounted yet; once the body is mounted (pre-warmed or
                  expanded), keeping `flex: 1` here splits the sheet 50/50 and creates a giant
                  empty black gap between the order-type tabs and Volume while dragging upward. */}
                <View
                  collapsable={false}
                  style={!shouldMountSheetBody ? styles.chartTradeSheetCollapsedDragSurface : undefined}
                >
                  {/* Drag gesture from the chart screen: dragging the handle up or down opens or
                    closes the sheet. */}

                  {/* Keep the pan recognizer on the handle only. The pinned
                    symbol control opens on touch-start, so sharing the whole
                    header with the pan recognizer could open the picker when
                    the user intended to drag the trade sheet. On legacy Android
                    (< 103), use pure RN Core PanResponder handlers so RNGH's
                    GestureDetector never allocates Reanimated worklets (`RTX5-MOBILE-4E`). */}
                  {USE_LEGACY_ANDROID_CHART_ANIM && sheet.chartTradeSheetDragPanHandlers ? (
                    <View collapsable={false} {...sheet.chartTradeSheetDragPanHandlers}>
                      <ChartTradeSheetDragHeader
                        styles={styles}
                        colors={colors}
                        sheet={sheet}
                        handlers={handlers}
                        compactForAppMenu={compactForAppMenu}
                      />
                    </View>
                  ) : (
                    <GestureDetector gesture={sheet.chartTradeSheetDragGesture}>
                      <View collapsable={false}>
                        {/* The grab handle. */}
                        <ChartTradeSheetDragHeader
                          styles={styles}
                          colors={colors}
                          sheet={sheet}
                          handlers={handlers}
                          compactForAppMenu={compactForAppMenu}
                        />
                      </View>
                    </GestureDetector>
                  )}

                  {/* Symbol button, SL / TP / expand buttons and order type tabs. */}
                  {/* Pinned symbol header - always visible, never scrolls away */}
                  <ChartTradeSheetPinnedHeader
                    styles={styles}
                    colors={colors}
                    symbolHeader={symbolHeader}
                    sheet={sheet}
                    handlers={handlers}
                    compactForAppMenu={compactForAppMenu}

                    // Lets the chart screen scroll the tab row, for example to show the chosen tab.
                    tabs={{
                      scrollRef: sheet.chartTradeTypeTabsOverlayScrollRef,
                    }}
                    components={components}
                  />
                </View>

                {/* Scrolling body: visible and interactive when expanded; pre-warmed directly
                    beneath the pinned header (0px gap) once collapsed entrance finishes or upward
                    drag starts, so dragging up glides smoothly at 60/120fps with zero empty void
                    and zero layout jump on release. On iOS, a UI-thread opacity fade prevents any
                    peek into the 16pt Home Indicator clearance strip while resting collapsed. On
                    Android, keep opacity at 1 (no offscreen alpha layer around ReactEditText,
                    `RTX5-MOBILE-2M`) since the collapsed viewport naturally clips below the tabs. */}
                {sheetBodyScrollView
                  ? (Platform.OS === 'ios' && sheet.chartTradeSheetBodyAnimatedStyle ? (
                      <ChartAnimatedView
                        collapsable={false}
                        needsOffscreenAlphaCompositing={false}
                        style={[
                          styles.chartTradeSheetContentScroll,
                          sheet.chartTradeSheetBodyAnimatedStyle,
                        ]}
                      >
                        {sheetBodyScrollView}
                      </ChartAnimatedView>
                    ) : (
                      sheetBodyScrollView
                    ))
                  : null}
              </View>
            </ChartAnimatedView>
          </View>
        ) : null}
      </ChartTradeSheetPortal>

      {/* Old compatibility copy of the sheet. It is always hidden and takes no touches. The chart
          screen keeps it switched off, because building it on each tap slowed the real sheet. */}
      {sheet.showHiddenInlineTradeSheet ? (
        <ChartAnimatedView
          pointerEvents="none"
          style={[
            { display: 'none' },
            styles.chartTradeSheetFrame,
            { height: sheet.chartTradeSheetMaxHeight },
            tradeSheetFrameBottom > 0 && { bottom: tradeSheetFrameBottom },
            sheet.chartTradeSheetAnimatedStyle,
          ]}
        >
          <View
            style={[
              styles.chartTradeSheet,
              styles.chartTradeSheetInline,
              styles.chartTradeSheetInlineFloating,
              sheet.useMtPendingTradeSheetLayout && styles.chartTradeSheetPending,
            ]}
          >
            {/* Handle of the hidden copy. */}
            {shouldShowChartTradeSheetHandle({ chartTradeSheetMode: sheet.chartTradeSheetMode }) ? (
              <View collapsable={false}>
                <ChartTradeSheetDragHeader
                  styles={styles}
                  colors={colors}
                  sheet={sheet}
                  handlers={handlers}
                />
              </View>
            ) : null}

            {/* Scroll box of the hidden copy, holding the older single-piece sheet content. */}
            <ScrollView
              canCancelContentTouches={Platform.OS === 'ios'}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustContentInsets={false}
              removeClippedSubviews={false}
              style={styles.chartTradeSheetContentScroll}
              contentContainerStyle={[
                styles.chartTradeSheetContent,
                { paddingBottom: sheet.chartTradeSheetContentBottomPadding },
              ]}
              nestedScrollEnabled
              bounces={false}
              keyboardShouldPersistTaps="always"
              keyboardDismissMode={sheet.chartTradeCommentFocused ? 'none' : Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              scrollEventThrottle={16}
              onScroll={handleTradeSheetScroll}
            >
              {/* The older single-piece sheet content (header, tabs and body together). */}
              <ChartTradeSheetContent
                components={components}
                styles={styles}
                isDark={isDark}
                colors={colors}
                symbolHeader={symbolHeader}
                sheet={sheet}
                handlers={handlers}
                tabs={{
                  scrollRef: sheet.chartTradeTypeTabsInlineScrollRef,
                }}
              />
            </ScrollView>
          </View>
        </ChartAnimatedView>
      ) : null}

      {/* Floating Sell / Lot / Buy row. It sits above the keyboard while the user edits the lot
          size. */}
      {showTradeFooterDock ? (
        // Full-size layer that lets touches pass through to the chart, except on the row itself.
        <View
          pointerEvents={tradeFooterDockVisible ? 'box-none' : 'none'}
          style={styles.footerTradeDockLayer}
        >
          {/* The row's box. Its bottom position keeps it above the keyboard. It is see-through
              until it is really visible. */}
          <View
            pointerEvents={tradeFooterDockVisible ? 'auto' : 'none'}
            needsOffscreenAlphaCompositing={false}
            style={[
              styles.footerTradeDock,
              {
                bottom: tradeFooterDockBottom,
                opacity: tradeFooterDockVisible ? 1 : 0,
              },
            ]}
          >
            {/* Live Sell / Buy buttons with the lot field between them. */}
            <LiveTradeButtons
              key={`chart-trade-footer-dock-${sheet.chartSymbol}`}

              // Block Sell / Buy while a pending order preview is shown on the chart.
              executionDisabled={sheet.chartPendingPreviewActive}
              symbol={sheet.chartSymbol}
              displayDecimals={symbolHeader.displayDecimals}
              lotSize={sheet.tradeVolume}
              volumeBounds={sheet.tradeVolumeBounds}
              chartWindowPaneId={sheet.chartWindowPaneId}

              // Called with the trade result, and with each stage of the trade for the receipt
              // cards.
              onTradeResult={sheet.onTradeResult}
              onTradeQueueEvent={sheet.onTradeQueueEvent}
              comment={sheet.chartTradeComment}

              // SL / TP the user set straight on the chart, sent with a new market order.
              stopLossPrice={sheet.directMarketStopLossPrice}
              takeProfitPrice={sheet.directMarketTakeProfitPrice}
              protectionDraftId={sheet.directMarketProtectionDraftId}
              pointSize={sheet.chartProtectionTickSize ?? 0}

              // Lot field actions: open the editor, type, finish typing, and step the lot down or
              // up.
              onEditLot={handlers.onEditLot}
              onOpenLotEditor={handlers.onOpenLotEditor}
              isLotEditing={footer.footerLotEditorFocused}
              lotDraft={footer.lotInput}
              lotInputRef={footer.footerLotEditorInputRef}
              onLotDraftChange={handlers.onLotDraftChange}
              onLotDraftBlur={handlers.onLotDraftBlur}
              onLotDraftEndEditing={handlers.onLotDraftEndEditing}
              onLotDraftSubmit={handlers.onLotDraftSubmit}
              onDecreaseLot={handlers.onDecreaseLot}
              onIncreaseLot={handlers.onIncreaseLot}
              fallbackBid={sheet.chartBid}
              fallbackAsk={sheet.chartAsk}
              isDark={isDark}
              buyColor={colors.blue}
              sellColor={colors.sellPrimary}
            />
          </View>
        </View>
      ) : null}

      {/* Pop-up list of lot sizes above the footer row. Not shown while the trade sheet is open. */}
      {footer.showFooterLotPicker && !sheet.showChartTradeSheet ? (
        <ChartFooterLotPicker
          visible={footer.showFooterLotPicker}
          mode={footer.footerLotPickerMode ?? 'absolute'}
          value={sheet.tradeVolume}
          bounds={sheet.tradeVolumeBounds}

          // Place the picker just above the trade row. If the row floats above the keyboard, lift
          // it the same amount.
          bottomOffset={
            footer.floatingFooterTradeRowVisible
              ? footer.footerTradeRowKeyboardOffset + FOOTER_LOT_PICKER_BASE_OFFSET
              : FOOTER_LOT_PICKER_BASE_OFFSET
          }
          styles={styles}
          onClose={handlers.onCloseFooterLotPicker}
          onSelect={handlers.onSelectFooterLot}
        />
      ) : null}

    </>
  );
}, areChartTradeOverlayLayerPropsEqual);

// Props for the normal footer row: the live buttons component, styles, the symbol and volume,
// trade result callbacks, SL / TP for a direct order, and all lot field actions.
type ChartTradeInlineFooterProps = {
  LiveTradeButtons: React.ComponentType<any>;
  styles: any;
  animatedStyle: any;
  legacyTranslateYAnim?: RNAnimated.Value;
  containerRef?: React.RefObject<View | null>;
  isDark: boolean;
  buyColor: string;
  sellColor: string;
  hideInlineTradeRow?: boolean;
  showFloatingFooterTradeRow: boolean;
  chartSymbol: string;
  chartWindowPaneId?: string;
  displayDecimals: number;
  tradeVolume: number;
  tradeVolumeBounds: any;

  // Called when a trade succeeds or fails, and when a trade request changes state in the queue.
  onTradeResult: (feedback: any) => void;
  onTradeQueueEvent: (event: any) => void;
  comment?: string;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  protectionDraftId?: string;
  pointSize?: number;

  // Lot field: open the editor, touch-down prime, current text, the input box, typing callbacks, and minus / plus.
  onEditLot: () => void;
  onPrepareLotEdit?: () => void;
  onOpenLotEditor: (mode?: 'absolute' | 'increase') => void;
  isLotEditing: boolean;
  lotDraft: string;
  lotInputRef: React.RefObject<TextInput | null>;
  onLotDraftChange: (text: string) => void;
  onLotDraftBlur: () => void;
  onLotDraftEndEditing: (event: any) => void;
  onLotDraftSubmit: (event?: any) => void;
  onDecreaseLot: () => void;
  onIncreaseLot: () => void;

  // Shows the lot in an error style when the typed size is not allowed.
  lotInvalid?: boolean;
  invalidLotDisplay?: string;

  // "active" is false while the chart is not running (for example another screen is open); the
  // buttons then stop following live prices. "executionDisabled" blocks Sell / Buy, for example
  // during a pending order preview.
  active?: boolean;
  executionDisabled?: boolean;
  fallbackBid?: number | null;
  fallbackAsk?: number | null;

  // Smaller layout for a chart window in split view.
  compactPane?: boolean;

  // Reports the row's size, so the chart screen can make room for it.
  onLayout?: (event: LayoutChangeEvent) => void;
};

// The normal Sell / Lot / Buy row under the chart. When the floating copy of this row is shown
// above the keyboard, this row hands over: it stops taking touches and leaves an empty box of the
// same height so the chart does not jump.
export const ChartTradeInlineFooter = React.memo(function ChartTradeInlineFooter({
  LiveTradeButtons,
  styles,
  animatedStyle,
  legacyTranslateYAnim,
  containerRef,
  isDark,
  buyColor,
  sellColor,
  hideInlineTradeRow = false,
  showFloatingFooterTradeRow,
  chartSymbol,
  chartWindowPaneId,
  displayDecimals,
  tradeVolume,
  tradeVolumeBounds,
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
  isLotEditing,
  lotDraft,
  lotInputRef,
  onLotDraftChange,
  onLotDraftBlur,
  onLotDraftEndEditing,
  onLotDraftSubmit,
  onDecreaseLot,
  onIncreaseLot,
  lotInvalid = false,
  invalidLotDisplay,
  active = true,
  executionDisabled = false,
  fallbackBid,
  fallbackAsk,
  compactPane = false,
  onLayout,
}: ChartTradeInlineFooterProps) {
  // The row is live only when the floating copy is not shown and the parent did not hide it.
  const inlineFooterReceivesTouches = !showFloatingFooterTradeRow && !hideInlineTradeRow;

  // Keep the row's space while the floating copy is shown.
  const shouldPreserveInlineFooterSpace = showFloatingFooterTradeRow && !hideInlineTradeRow;

  const footerBody = inlineFooterReceivesTouches ? (
    <LiveTradeButtons

      // A new key per symbol gives fresh buttons when the symbol changes.
      key={`chart-trade-inline-footer-${chartSymbol}`}
      executionDisabled={executionDisabled}
      symbol={chartSymbol}
      chartWindowPaneId={chartWindowPaneId}
      displayDecimals={displayDecimals}
      lotSize={tradeVolume}
      volumeBounds={tradeVolumeBounds}
      onTradeResult={onTradeResult}
      onTradeQueueEvent={onTradeQueueEvent}
      comment={comment}
      stopLossPrice={stopLossPrice}
      takeProfitPrice={takeProfitPrice}
      protectionDraftId={protectionDraftId}
      pointSize={pointSize}
      onEditLot={onEditLot}
      onPrepareLotEdit={onPrepareLotEdit}
      onOpenLotEditor={onOpenLotEditor}
      isLotEditing={isLotEditing}
      lotDraft={lotDraft}
      lotInputRef={lotInputRef}
      onLotDraftChange={onLotDraftChange}
      onLotDraftBlur={onLotDraftBlur}
      onLotDraftEndEditing={onLotDraftEndEditing}
      onLotDraftSubmit={onLotDraftSubmit}
      onDecreaseLot={onDecreaseLot}
      onIncreaseLot={onIncreaseLot}
      lotInvalid={lotInvalid}
      invalidLotDisplay={invalidLotDisplay}
      active={active}
      fallbackBid={fallbackBid}
      fallbackAsk={fallbackAsk}
      isDark={isDark}
      buyColor={buyColor}
      sellColor={sellColor}
      compactPane={compactPane}
    />

    // Empty box of the same height while the floating copy is shown.
  ) : shouldPreserveInlineFooterSpace ? (
    <View pointerEvents="none" style={INLINE_FOOTER_TRADE_ROW_RESERVE_STYLE} />
  ) : null;

  // On legacy Android (< 103), use RN core NativeAnimated.View driven by the exact
  // same `translateYAnim` as the bottom Tab Bar (zero Reanimated worklets, 0px seam).
  if (legacyTranslateYAnim) {
    return (
      <RNAnimated.View
        ref={containerRef}
        pointerEvents={inlineFooterReceivesTouches ? 'auto' : 'none'}
        onLayout={onLayout}
        style={[styles.bottomArea, { transform: [{ translateY: legacyTranslateYAnim }] }]}
      >
        {footerBody}
      </RNAnimated.View>
    );
  }

  return (
    // Animated box at the bottom of the chart. The parent's animation can move or fade it.
    <Animated.View
      ref={containerRef}
      pointerEvents={inlineFooterReceivesTouches ? 'auto' : 'none'}
      onLayout={onLayout}
      style={[styles.bottomArea, animatedStyle]}
    >
      {footerBody}
    </Animated.View>
  );
});
