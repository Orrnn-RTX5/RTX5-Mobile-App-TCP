// =============================================================================
// FILE: src/ui/components/TradeFeedbackModal.tsx
// PURPOSE: Absolute-positioned trade execution feedback overlay displaying
//   either a compact confirmed fill receipt bar or a detailed alert card for
//   order rejections and unconfirmed ("Confirmation Pending") submissions.
// UI ROLE:
//   - Deliberately rendered as a regular absolute-fill `View` (`zIndex: 10050`)
//     rather than a native window popup so presenting or dismissing trade
//     feedback never causes the chart WebView to blink or recompose.
//   - Mode 1 (Confirmed Execution Receipt — `receipt !== null`): renders a
//     compact bottom card (`[BUY/SELL Tile] [Symbol + Volume] [Done Button]`)
//     floating above the chart footer / order ticket without blocking touches
//     on the rest of the screen (`pointerEvents="box-none"`).
//   - Mode 2 (Rejection or Unconfirmed Submission — `receipt === null`):
//     renders a centered alert dialog over a dimmed backdrop with status icon,
//     title ("Order Rejected" or "Order Submitted - Confirmation Pending"),
//     detailed broker message box, and a primary "Dismiss" / "Close" button.
// =============================================================================

// Import Ionicons for status checkmarks, warning/error icons, and the close button glyph.
import Ionicons from '@expo/vector-icons/Ionicons';

// Import React for component definition and `React.memo`.
import React from 'react';

// Import React Native layout, scroll, text, platform detection, and stylesheet primitives.
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

// Import safe-area inset hook so the bottom receipt bar and centered card clear device notches and home indicators.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import low-latency `FastPressable` aliased as `Pressable` for the "Done" / "Dismiss" buttons.
import { FastPressable as Pressable } from './FastPressable';

// Import pre-built dark and light glass theme palettes (`GDark`, `GLight`).
import { GDark, GLight } from '../theme/glass';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, MAX_FONT_SIZE_MULTIPLIER, TABULAR_NUMS, TEXT_METRICS, TYPE } from '../theme/typography';

// Import the pure receipt resolver and input type that validates whether broker execution evidence is complete.
import {
  resolveConfirmedTradeReceipt,
  type TradeFeedbackPresentationInput,
} from './tradeFeedbackPresentation';

// Full state shape accepted by `TradeFeedbackModal`, extending `TradeFeedbackPresentationInput` with copy and chart ownership metadata.
export interface TradeFeedbackState extends TradeFeedbackPresentationInput {
  // Optional headline override for rejections or unconfirmed submissions.
  title?: string;

  // Optional body explanation override from the broker response.
  message?: string;

  // Optional ISO/timestamp string of the execution event (used to key auto-dismiss timers).
  executedAt?: string;

  /** Exact Chart SL/TP draft that produced this execution result. */
  protectionDraftId?: string;

  /** Immutable chart-window owner captured when the action was submitted. */
  chartWindowPaneId?: string;
}

// Default hidden initial state constant used by screens managing a `TradeFeedbackState` hook.
export const TRADE_MODAL_INITIAL: TradeFeedbackState = {
  visible: false,
  type: 'success',
};

// Render the trade execution feedback overlay (either compact bottom receipt or centered rejection/unconfirmed card).
export const TradeFeedbackModal = React.memo(({
  // Current trade feedback state object.
  state,

  // Callback invoked when the user taps "Done", "Dismiss", "Close", or the backdrop.
  onClose,

  // Whether dark theme is active (defaults to `true`).
  isDark = true,
}: {
  state: TradeFeedbackState;
  onClose: () => void;
  isDark?: boolean;
}) => {
  // Read hardware safe-area insets.
  const insets = useSafeAreaInsets();

  // Absolute overlays span their parent's padding box, including Screen insets.
  const leftInset = insets.left;
  const rightInset = insets.right;

  // Render nothing when the feedback state is hidden.
  if (!state.visible) return null;

  // Attempt to resolve a verified, broker-confirmed fill receipt from `state`.
  const receipt = resolveConfirmedTradeReceipt(state);

  // Check trade direction and status flags.
  const isBuy = state.side === 'buy';
  const isSell = state.side === 'sell';
  const isSuccess = state.type === 'success';

  // A `'success'` state without complete execution evidence (`receipt === null`) is treated as an unconfirmed submission warning.
  const isUnconfirmedSubmission = isSuccess && receipt === null;

  // Select the active glass color palette.
  const palette = isDark ? GDark : GLight;

  // Primary and translucent-tint colors for BUY, SELL, generic SUCCESS, and ERROR states.
  const BUY_HEX = palette.trading.buy.primary;
  const BUY_SOFT_RGBA = isDark
    ? 'rgba(52,125,255,0.14)'
    : 'rgba(37,99,235,0.10)';

  const SELL_HEX = palette.trading.sell.primary;
  const SELL_SOFT_RGBA = isDark
    ? 'rgba(220,38,38,0.14)'
    : 'rgba(220,38,38,0.08)';

  const SUCCESS_HEX = palette.trading.profit;
  const SUCCESS_SOFT_RGBA = isDark
    ? 'rgba(16,185,129,0.14)'
    : 'rgba(5,150,105,0.10)';

  const ERR_HEX = palette.trading.loss;
  const ERR_SOFT_RGBA = isDark
    ? 'rgba(239,68,68,0.14)'
    : 'rgba(220,38,38,0.10)';

  // Choose primary accent color and soft badge tint based on outcome and order side.
  const accent = isSuccess
    ? (isBuy ? BUY_HEX : isSell ? SELL_HEX : SUCCESS_HEX)
    : ERR_HEX;

  const accentSoft = isSuccess
    ? (isBuy ? BUY_SOFT_RGBA : isSell ? SELL_SOFT_RGBA : SUCCESS_SOFT_RGBA)
    : ERR_SOFT_RGBA;

  // Surface, border, and typography colors from the active palette.
  const cardBg = palette.glass2;
  const subtleBorder = palette.border;
  const textPrimary = palette.text;
  const textMuted = palette.textSub;

  // Resting and pressed background fills for the compact receipt's "Done" button.
  const doneSurface = isDark ? 'rgba(255,255,255,0.08)' : palette.inputBg;
  const donePressedSurface = isDark ? 'rgba(255,255,255,0.13)' : '#E8EEF7';

  // Format numeric lot volume to 2 decimal places when available.
  const volumeLabel = typeof state.volume === 'number' && Number.isFinite(state.volume)
    ? state.volume.toFixed(2)
    : '';

  const detailedVolumeLabel = volumeLabel ? `${volumeLabel} lot` : '';

  // Build subtitle summary (`"XAUUSD - 0.01 lot"`) for unconfirmed submission cards.
  const successSummaryText = [state.symbol, detailedVolumeLabel].filter(Boolean).join(' - ');

  // Resolve the dialog title for unconfirmed submissions vs. rejected orders.
  const detailedTitle = isUnconfirmedSubmission
    ? (
      state.executionConfirmed === false
        ? state.title || 'Order Submitted - Confirmation Pending'
        : 'Order Confirmation Pending'
    )
    : state.title || 'Order Rejected';

  // Resolve the explanatory message shown inside the alert box.
  const detailedMessage = state.message || (
    isUnconfirmedSubmission
      ? 'The broker did not return complete execution evidence. Verify the order before acting on it.'
      : 'The broker rejected this order.'
  );

  // Reveal immediately and keep receipt updates stable. An absolute overlay
  // also avoids forcing the chart WebView to recompose during presentation.

  // Mode 1: Broker-confirmed fill receipt — render the compact bottom pill card.
  if (receipt) {
    const sideColor = receipt.side === 'buy' ? BUY_HEX : SELL_HEX;
    const sideSurface = receipt.side === 'buy' ? BUY_SOFT_RGBA : SELL_SOFT_RGBA;

    return (
      <View
        style={[
          tfmStyles.receiptOverlay,
          {
            paddingBottom: Math.max(112, insets.bottom + 104),
            paddingLeft: leftInset + 16,
            paddingRight: rightInset + 16,
          },
        ]}
        pointerEvents="box-none"
      >
        {/* Compact horizontal receipt card: [BUY/SELL Tile] [Symbol + Lot Volume] [Done Button] */}
        <View
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          accessibilityLabel={
            `${receipt.symbol}, ${receipt.sideAccessibilityLabel}, `
            + `${receipt.volumeLabel} lots, ${receipt.doneLabel}`
          }
          style={[
            tfmStyles.receiptCard,
            {
              backgroundColor: cardBg,
              borderColor: subtleBorder,
              shadowColor: isDark ? '#000000' : '#64748B',
              shadowOpacity: isDark ? 0.30 : 0.12,
            },
          ]}
        >
          {/* Left colored tile displaying "BUY" or "SELL" */}
          <View style={[tfmStyles.receiptSideTile, { backgroundColor: sideSurface }]}>
            <Text
              style={[tfmStyles.receiptSideText, { color: sideColor }]}
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            >
              {receipt.sideLabel}
            </Text>
          </View>

          {/* Center column displaying the instrument symbol and 2-decimal lot volume */}
          <View style={tfmStyles.receiptCopy}>
            <Text
              style={[tfmStyles.receiptSymbol, { color: textPrimary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            >
              {receipt.symbol}
            </Text>
            <Text
              style={[tfmStyles.receiptVolume, { color: textMuted }]}
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
            >
              {receipt.volumeLabel}
            </Text>
          </View>

          {/* Right-hand "Done" button to dismiss the confirmed receipt immediately */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss trade confirmation"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [
              tfmStyles.receiptDoneButton,
              {
                backgroundColor: pressed ? donePressedSurface : doneSurface,
                borderColor: subtleBorder,
              },
            ]}
          >
            <Text
              style={[tfmStyles.receiptDoneText, { color: textPrimary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            >
              {receipt.doneLabel}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  // Mode 2: Order rejection or unconfirmed submission — render the centered alert card over a dimmed backdrop.
  return (
    <View style={[
      tfmStyles.overlay,
      {
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 12,
        paddingLeft: leftInset + 18,
        paddingRight: rightInset + 18,
      },
    ]} pointerEvents="box-none">
      {/* Full-screen backdrop press target that dismisses the alert card when tapped */}
      <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />

      {/* Centered alert card */}
      <View
        style={[
          tfmStyles.card,
          {
            backgroundColor: cardBg,
            borderColor: subtleBorder,
          },
        ]}
      >
        <ScrollView style={tfmStyles.detailScroll} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'}>
        {/* Top header row: [Status Icon] [Title + Optional Symbol/Volume Subtitle] [Close X Button] */}
        <View style={tfmStyles.statusRow}>
          <View style={[tfmStyles.statusIcon, { backgroundColor: accentSoft, borderColor: accent }]}>
            <Ionicons
              name={isUnconfirmedSubmission ? 'time-outline' : isSuccess ? 'checkmark' : 'close'}
              size={21}
              color={accent}
            />
          </View>
          <View style={tfmStyles.statusTextCol}>
            <Text
              style={[tfmStyles.statusTitle, { color: textPrimary }]}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
            >
              {detailedTitle}
            </Text>
            {isSuccess && successSummaryText ? (
              <Text
                style={[tfmStyles.statusSubtitle, { color: textMuted }]}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
              >
                {successSummaryText}
              </Text>
            ) : null}
          </View>
          <Pressable style={tfmStyles.closeBtn} onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={18} color={textMuted} />
          </Pressable>
        </View>

        {/* Tinted callout box containing the info/alert icon and detailed broker message */}
        <View style={[tfmStyles.errorBox, { backgroundColor: accentSoft, borderColor: accent }]}>
          <Ionicons
            name={isUnconfirmedSubmission ? 'information-circle' : 'alert-circle'}
            size={18}
            color={accent}
            style={tfmStyles.errorIcon}
          />
          <Text
            style={[tfmStyles.errorMsg, { color: textPrimary }]}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
          >
            {detailedMessage}
          </Text>
        </View>

        {/* Bottom primary button row ("Close" for unconfirmed submissions, "Dismiss" for rejections) */}
        <View style={tfmStyles.actionsRow}>
          <Pressable
            style={[tfmStyles.actionBtnPrimary, { backgroundColor: accent }]}
            onPress={onClose}
          >
            <Text
              style={tfmStyles.actionBtnPrimaryText}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            >
              {isUnconfirmedSubmission ? 'Close' : 'Dismiss'}
            </Text>
          </Pressable>
        </View>
        </ScrollView>
      </View>
    </View>
  );
});

// Stylesheet for both the compact bottom receipt card and the centered rejection/unconfirmed alert card.
const tfmStyles = StyleSheet.create({
  // Full-screen bottom-aligned container for the compact confirmed trade receipt.
  receiptOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 16,

    // Above the chart footer/order ticket actions without blocking the screen.
    zIndex: 10050,
    elevation: 10050,
  },

  // Compact 328px-max horizontal card for a confirmed trade receipt.
  receiptCard: {
    width: '100%',
    maxWidth: 328,
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    direction: 'ltr',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 18,
    elevation: 14,
  },

  // Rounded square badge displaying "BUY" or "SELL" (grows cleanly with Dynamic Type).
  receiptSideTile: {
    minWidth: 42,
    minHeight: 42,
    paddingHorizontal: 6,
    paddingVertical: 4,
    flexShrink: 0,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Compact uppercase typography inside `receiptSideTile`.
  receiptSideText: {
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.overline,
    ...TEXT_METRICS,
  },

  // Middle flex column holding the symbol and lot volume labels.
  receiptCopy: {
    flex: 1,
    minWidth: 0,
  },

  // Crisp symbol text inside the confirmed receipt.
  receiptSymbol: {
    fontSize: FONT_SIZE.lg,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
  },

  // Tabular-numeral volume label below the symbol.
  receiptVolume: {
    marginTop: 1,
    ...TYPE.captionMedium,
    fontVariant: TABULAR_NUMS,
  },

  // Right-side "Done" button (62x44px minimum touch area; grows cleanly with Dynamic Type).
  receiptDoneButton: {
    minWidth: 62,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexShrink: 0,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // "Done" button text.
  receiptDoneText: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },

  // Full-screen dimmed backdrop container for the centered rejection/unconfirmed dialog.
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(3,6,16,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,

    // Above chart sheet/host so feedback never forces a WebView remount.
    zIndex: 10050,
    elevation: 10050,
  },

  // Centered 328px-max alert card for rejections and unconfirmed order warnings.
  card: {
    width: '100%',
    maxWidth: 328,
    maxHeight: '100%',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.28,
    shadowRadius: 26,
    elevation: 20,
  },

  // Scroll wrapper inside the alert card so long broker rejection messages remain readable on short screens.
  detailScroll: { flexGrow: 0, flexShrink: 1 },

  // Header row inside the alert card containing the status icon, title column, and close X button.
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
  },

  // 38x38 circular badge housing the status icon (`time-outline`, `checkmark`, or `close`).
  statusIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.25,
    marginRight: 11,
  },

  // Flex column holding `statusTitle` and optional `statusSubtitle`.
  statusTextCol: {
    flex: 1,
    minWidth: 0,
  },

  // Alert title ("Order Rejected" / "Order Submitted - Confirmation Pending").
  statusTitle: {
    ...TYPE.cardTitle,
    fontWeight: FONT_WEIGHT.semibold,
  },

  // Muted subtitle showing `"SYMBOL - X.XX lot"` when applicable.
  statusSubtitle: {
    marginTop: 3,
    ...TYPE.caption,
  },

  // Top-right 30x30 circular close (`X`) button.
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },

  // Tinted bordered box displaying the detailed rejection or warning message.
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginHorizontal: 16,
    marginBottom: 14,
    paddingVertical: 12,
    paddingHorizontal: 13,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },

  // Spacing beside the 18px alert/info icon inside `errorBox`.
  errorIcon: {
    marginRight: 10,
  },

  // Multi-line message text inside `errorBox`.
  errorMsg: {
    flex: 1,
    ...TYPE.bodyCompact,
    lineHeight: 19,
  },

  // Bottom horizontal container for the primary dismiss button.
  actionsRow: {
    flexDirection: 'row',
    paddingHorizontal: 14,
  },

  // Full-width 44px-tall primary button ("Dismiss" / "Close").
  actionBtnPrimary: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },

  // White label inside `actionBtnPrimary`.
  actionBtnPrimaryText: {
    color: '#fff',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.normal,
    ...TEXT_METRICS,
  },
});
