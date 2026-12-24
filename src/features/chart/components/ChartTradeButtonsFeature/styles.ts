// =============================================================================
// FILE: styles.ts
//
// Styles of the chart Buy / Sell bar (ChartTradeButtons): the SELL and BUY tiles, the lot box in
// the middle (arrows, value, text field, iPhone "Apply" bar) and the big "mt5-market" buttons.
// Groups, in order:
// - baseStyles: sizes and layout used in both light and dark mode.
// - lightStyles / darkStyles: only the colors that differ between the two modes.
// - textBaseStyles: text styles for the lot value, lot field and "Apply" button.
// The row height constant is also used by the split chart window and the chart trade feature.
// =============================================================================

import { Platform, StyleSheet } from 'react-native';
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS } from '../../../../ui/theme/typography';

// Height of the Buy / Sell row in points (it grows with a bigger system text size).
export const COMPACT_TRADE_FOOTER_ROW_HEIGHT = 40;

// Layout styles for both light and dark mode.
export const baseStyles = StyleSheet.create({
  // "mt5-market" style: a row of two big rounded buttons, always laid out left to right.
  chartTradeMarketActionRow: { flexDirection: 'row', direction: 'ltr', gap: 12, marginTop: 2 },
  chartTradeMarketActionButton: {
    flex: 1, minHeight: 48, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 10, paddingVertical: 6,
  },

  // A light white border while an order of this side is on its way.
  // Busy cue without dimming the whole tile (dimming reads as blink/shrink).
  chartTradeMarketActionButtonBusy: {
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.55)',
  },

  // Faded look for an invalid lot, and a stronger fade for disabled buttons.
  // Invalid lot: keep height/layout; only reduce opacity slightly.
  actionBtnLotInvalid: { opacity: 0.7 },
  chartTradeActionButtonDisabled: { opacity: 0.5 },

  // "mt5-market" texts: the side name (upper case) and the "lots · price" line under it.
  chartTradeMarketActionTitle: {
    color: '#FFFFFF', fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.badge, textTransform: 'uppercase', textAlign: 'center',
    ...TEXT_METRICS,
  },

  chartTradeMarketActionMeta: {
    color: '#FFFFFF', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium,
    marginTop: 1, fontVariant: TABULAR_NUMS, textAlign: 'center',
    opacity: 0.95,
    ...TEXT_METRICS,
  },

  // The normal Buy / Sell row: three parts side by side, gray lines on top and bottom.
  tradeControlsRow: {
    flexDirection: 'row', direction: 'ltr', alignItems: 'stretch',
    marginBottom: 0, gap: 0, paddingLeft: 0, paddingRight: 0,
    paddingVertical: 0, minHeight: COMPACT_TRADE_FOOTER_ROW_HEIGHT,
    overflow: 'visible',
    borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#9E9E9E',
  },

  // Slot that holds the SELL or BUY tile; both share the free width equally.
  actionButtonSlot: {
    flex: 1, minWidth: 0, alignItems: 'stretch', alignSelf: 'stretch',
    height: COMPACT_TRADE_FOOTER_ROW_HEIGHT, overflow: 'hidden',
  },

  // The SELL / BUY tile itself: fills its slot, square corners, content centered.
  actionBtn: {
    width: '100%', height: '100%', alignSelf: 'stretch', borderRadius: 0, minHeight: COMPACT_TRADE_FOOTER_ROW_HEIGHT, minWidth: 0,
    paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1,
    justifyContent: 'center', alignItems: 'center', position: 'relative',
  },

  // Center lot box slot: width is derived continuously from measured container width; 82 in compact mode.
  actionLotSlot: {
    minWidth: 82, maxWidth: 184, flexShrink: 0,
    alignSelf: 'stretch', height: COMPACT_TRADE_FOOTER_ROW_HEIGHT, overflow: 'hidden',
  },

  actionLotSlotCompact: {
    width: 82, minWidth: 82, maxWidth: 82,
  },

  // The lot box: centered lot value in one row with a border.
  actionLotControl: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%',
    borderRadius: 0, borderWidth: 1, overflow: 'hidden',
  },

  // Blue bottom line while the user types a valid lot size; red when live draft is invalid.
  actionLotControlEditing: { borderBottomWidth: 1, borderBottomColor: '#2563EB' },
  actionLotControlEditingInvalid: { borderBottomWidth: 1, borderBottomColor: '#EF4444' },

  // The lot value button in the middle of the box.
  actionLotPill: {
    flex: 1, minWidth: 0, height: '100%', paddingHorizontal: 4,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent',
    position: 'relative', zIndex: 3, elevation: 3,
  },

  // The down / up arrow buttons (narrower in compact mode, faded when disabled).
  actionLotAdjustButton: {
    width: 32, height: '100%', alignItems: 'center', justifyContent: 'center',
    position: 'relative', zIndex: 2, elevation: 2,
  },

  actionLotAdjustButtonCompact: {
    width: 22,
  },

  actionLotAdjustButtonDisabled: { opacity: 0.35 },

  // Hides the arrow icons of the real buttons when the overlay copy is shown on top.
  actionLotUnderlayIconHidden: { opacity: 0 },

  // The picture-only overlay of arrows and lot value, drawn on top of the lot box.
  actionLotCommittedOverlay: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
    elevation: 20,
    backgroundColor: 'transparent',
  },

  // Arrow box and value area inside that overlay.
  actionLotCommittedIconBox: {
    width: 32,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },

  actionLotCommittedValue: {
    flex: 1,
    minWidth: 0,
  },

  // Fully see-through text (takes space but cannot be seen).
  actionLotDisplayGhost: {
    opacity: 0,
  },

  // Box around the lot text field while typing.
  // Keep elevation at 0 so Android HWUI does not allocate a shadow pass inside the animating footer.
  actionLotInputWrap: {
    flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
    position: 'relative', zIndex: 3,
  },

  // Center slot between the down/up chevrons when Android keeps the numeric
  // TextInput persistently mounted under the display button.
  actionLotCenterSlot: {
    flex: 1, minWidth: 0, height: '100%', position: 'relative',
  },

  // Keeps the persistent Android decimal-pad TextInput hidden when not editing
  // so dismissing never detaches the IME (avoiding QWERTY flash) and opening
  // focuses synchronously on frame 0.
  actionLotInputHidden: {
    opacity: 0,
  },

  // Overlay button placed over the persistently mounted Android TextInput when
  // not editing, preserving tap-to-edit and long-press-for-picker behavior.
  actionLotPillOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 5,
    elevation: 5,
  },

  // The iPhone bar above the keyboard, and its "Apply" button on the right.
  actionLotKeyboardAccessory: {
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'flex-end',
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },

  actionLotKeyboardAccessoryButton: {
    minHeight: 36,
    minWidth: 72,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Small side label ("SELL" / "BUY") pinned to the top left corner of a tile.
  actionBtnHeader: {
    position: 'absolute', top: 2, left: 6, zIndex: 1,
    flexDirection: 'row', justifyContent: 'flex-start', alignItems: 'center',
  },

  actionBtnLabelTitle: { color: '#FFFFFF', fontSize: FONT_SIZE.nano, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: LETTER_SPACING.badge, ...TEXT_METRICS },

  // Big white price on a tile. Digits have equal widths so the price does not jump when it
  // changes. Keep Gaussian textShadow on iOS only — Android Skia blur uploads stall HWUI on
  // high-frequency Bid/Ask ticks.
  actionBtnPriceText: {
    width: '100%',
    color: '#FFFFFF',
    fontSize: FONT_SIZE.lg,
    lineHeight: 25,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    textAlign: 'center',
    paddingHorizontal: 4,
    includeFontPadding: false,
    ...(Platform.OS === 'ios'
      ? {
          textShadowColor: 'rgba(0,0,0,0.35)',
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 1.5,
        }
      : null),
  },

  // Narrower overlay arrow box in compact mode.
  actionLotCommittedIconBoxCompact: {
    width: 22,
  },

  // Smaller price text in compact mode.
  actionBtnPriceTextCompact: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.md,
    paddingHorizontal: 1,
  },

  // The bigger last two digits of the price.
  actionBtnPriceTrailingText: {
    fontSize: FONT_SIZE.hero,
    lineHeight: 25,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },

  // Compact trailing pip digits for narrow panes / cover screens so 24pt digits never overflow.
  actionBtnPriceTrailingTextCompact: {
    fontSize: FONT_SIZE.xl,
    lineHeight: LINE_HEIGHT.base,
  },
});

// Light mode colors: white lot box, gray borders, dark text.
export const lightStyles = StyleSheet.create({
  tradeControlsRow: { borderColor: '#9E9E9E' },
  actionLotSlot: { backgroundColor: '#FFFFFF' },
  actionLotControl: { backgroundColor: '#FFFFFF', borderColor: '#CBD5E1' },
  actionLotControlPicker: { borderColor: '#CBD5E1' },
  actionLotValue: { color: '#0F172A' },
  actionLotAdjustIcon: { color: '#475569' },
  actionLotAdjustIconDisabled: { color: '#94A3B8' },
  actionLotInput: { color: '#0F172A' },
  actionLotKeyboardAccessory: { backgroundColor: '#F8FAFC', borderTopColor: '#CBD5E1' },
});

// Dark mode colors: dark gray lot box, dark borders, light text.
export const darkStyles = StyleSheet.create({
  tradeControlsRow: { borderColor: '#334155' },
  actionLotSlot: { backgroundColor: '#1F2937' },
  actionLotControl: { backgroundColor: '#1F2937', borderColor: '#334155' },
  actionLotControlPicker: { borderColor: '#334155' },
  actionLotValue: { color: '#F8FAFC' },
  actionLotAdjustIcon: { color: '#CBD5E1' },
  actionLotAdjustIconDisabled: { color: '#64748B' },
  actionLotInput: { color: '#F8FAFC' },
  actionLotKeyboardAccessory: { backgroundColor: '#1E1E1E', borderTopColor: '#334155' },
});

// Text styles shared by both modes.
export const textBaseStyles = StyleSheet.create({
  // Lot value text, drawn above the buttons.
  actionLotValue: {
    minWidth: 0,
    fontSize: FONT_SIZE.lg,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    textAlign: 'center',
    textAlignVertical: 'center',
    includeFontPadding: false,
    position: 'relative',
    zIndex: 4,
    elevation: 4,
  },

  // Lot text field text: fills full center slot height so tapping anywhere in the
  // lot box directly focuses the native input with exact MT5 cursor placement.
  actionLotInput: {
    width: '100%', height: '100%', fontSize: FONT_SIZE.lg, lineHeight: LINE_HEIGHT.base, fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS, textAlign: 'center', textAlignVertical: 'center',
    paddingVertical: 0, paddingHorizontal: 0,
    includeFontPadding: false,
  },

  // Blue "Apply" text.
  actionLotKeyboardAccessoryButtonText: {
    color: '#2563EB',
    fontSize: FONT_SIZE.xl,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
});
