// =============================================================================
// FILE: ChartScreen.web.styles.ts
//
// Styles (look and layout) for the web Chart screen (ChartScreen.web.tsx). makeStyles builds every
// style for the current theme colors and for dark or light mode. Groups, in order:
// - Header: wrapper, title row, symbol block (flags, name, group badge), live price, balance
//   texts, account type dot.
// - Main card and chart area: drawing toolbar on the left, floating draw button, toolbar above the
//   chart, O / H / L / C values box, toolbar buttons.
// - Chart helpers: axis labels, price tag, crosshair text.
// - Bottom trading area: sentiment bar, Sell / Buy buttons, volume (lot) box.
// - Overlays: loading / error / no data message with buttons.
// - TradingView-style legend and bottom range bar.
// Some styles here are not used by the screen any more but are kept. Bid = sell price, ask = buy
// price, lot = trade size.
// =============================================================================

// Imports: React Native's style helper and the theme color type.
import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

/**
 * Builds all styles of the web Chart screen for one theme (T) and dark / light mode.
 */
export function makeStyles(T: ThemeColors, isDark: boolean) {
  // Shared colors: page, chart and bottom area backgrounds, buy blue, sell red, grey text.
  const APP_BG = isDark ? '#121212' : T.bg;
  const CHART_CANVAS_BG = isDark ? '#121212' : '#FFFFFF';
  const BOTTOM_AREA_BG = isDark ? '#121212' : '#F8FAFC';
  const BLUE = T.trading.buy.primary;
  const RED = T.trading.sell.primary;
  const TEXT_MUTED = T.textMuted;

  return StyleSheet.create({
    // The whole page.
    screen: { backgroundColor: APP_BG, paddingHorizontal: 0 },

    // Header box at the top, with a thin line under it.
    /* â”€â”€ Header Wrapper (2-row) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    headerWrapper: {
      backgroundColor: isDark ? '#121212' : '#FFFFFF',
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : '#E5E7EB',
      zIndex: 10,
    },

    // Header row 1: the centred title.
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
      height: 40,
      marginTop: 16,
    },

    // Menu button area.
    hamburgerBtn: {
      padding: 4,
      marginLeft: -4,
    },

    // Header row 2: symbol on the left, price on the right.
    /* â”€â”€ Compact Header (Row 2) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    compactHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 0,
      paddingBottom: 6,
      marginTop: -4,
    },

    // Symbol block (tap target that opens the symbol list).
    symbolSection: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flex: 1,
      marginTop: -8,
    },

    // Two round country flags that overlap a little.
    flagStack: {
      flexDirection: 'row',
      alignItems: 'center',
    },

    // One round flag with a border; the second flag is moved left to overlap the first.
    flagCircle: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 2,
      borderColor: isDark ? '#0B101E' : '#FFFFFF',
    },

    flagOverlap: {
      marginLeft: -10,
    },

    // Symbol name row and the symbol text.
    symbolNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },

    symbolText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Small grey badge with the symbol group (FOREX, METAL...), and its text.
    fxBadge: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 3,
    },

    fxBadgeText: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.5,
    },

    // Full symbol name under the short name.
    symbolSubText: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 1,
    },

    // Live price block in the header.
    /* â”€â”€ Center: Live Price â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    priceSection: {
      alignItems: 'center',
      justifyContent: 'center',
      flex: 1,
    },

    // Big live price with equal-width digits, so it does not jump while it changes.
    livePriceText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // Small change text under the price.
    priceChangeText: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      marginTop: 1,
    },

    // Right side of the header.
    /* â”€â”€ Right: Price Change â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    rightSection: {
      alignItems: 'flex-end',
      flex: 1,
    },

    // Balance block, and the balance amount below it.
    balanceContainer: {
      alignItems: 'flex-end',
    },

    balanceText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // Small upper-case label above the balance, and the currency text.
    balanceLabel: {
      color: isDark ? '#FFFFFF' : '#64748B',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
      marginBottom: 1,
    },

    currencyText: {
      fontSize: FONT_SIZE.micro,
      color: isDark ? '#94A3B8' : '#64748B',
      fontWeight: FONT_WEIGHT.medium,
    },

    // Daily change in percent under the live price.
    priceChangePct: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      marginTop: 1,
    },

    // Row for small header buttons.
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 3,
    },

    // Header title ("Chart").
    headerTitleContainer: {
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitleText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
    },

    // Small dot for the account type: green for demo, yellow for live.
    accountDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },

    dotDemo: {
      backgroundColor: T.trading.profit,
    },

    dotLive: {
      backgroundColor: isDark ? '#FACC15' : '#D97706',
    },

    // Account type text (DEMO / LIVE) in the same colors.
    accountTypeText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.5,
    },

    textDemo: {
      color: T.trading.profit,
    },

    textLive: {
      color: isDark ? '#FACC15' : '#D97706',
    },

    // Main body under the header.
    /* â”€â”€ Card (main body) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    card: {
      flex: 1,
      backgroundColor: 'transparent',
    },

    // Area that holds the toolbar and the chart.
    chartContainer: {
      flex: 1,
      backgroundColor: CHART_CANVAS_BG,
      position: 'relative',
    },

    // Left drawing toolbar with a fixed width of 50.
    leftToolbar: {
      width: 50,
      minWidth: 50,
      maxWidth: 50,
      flexShrink: 0,
      flexGrow: 0,
      backgroundColor: isDark ? '#121212' : '#F8FAFC',
      borderRightWidth: 1,
      borderRightColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)',
    },

    // When not in fullscreen, the drawing toolbar floats over the chart on an almost solid
    // background.
    leftToolbarOverlay: {
      position: 'absolute' as any,
      left: 0,
      top: 0,
      bottom: 0,
      zIndex: 50,
      height: '100%',
      backgroundColor: isDark ? 'rgba(0,0,0,0.92)' : 'rgba(255,255,255,0.95)',
      borderRightWidth: 1,
      borderRightColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
    },

    // Round floating button at the bottom left of the chart, with a shadow.
    floatingDrawBtn: {
      position: 'absolute' as any,
      left: 12,
      bottom: 30,
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      alignItems: 'center',
      justifyContent: 'center',

      // Soft shadow under the button.
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 6,
      elevation: 8,
      zIndex: 40,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
    },

    // Tool icons stacked in a column.
    leftToolbarContent: {
      alignItems: 'center',
      paddingVertical: 8,
      gap: 2,
    },

    // One tool button; the chosen tool gets a light blue background.
    toolIcon: {
      width: 38,
      height: 38,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 5,
    },

    toolIconActive: {
      backgroundColor: isDark ? 'rgba(41, 98, 255, 0.18)' : 'rgba(41, 98, 255, 0.10)',
      borderRadius: 5,
    },

    // Thin line between tool groups.
    toolSeparator: {
      width: 24,
      height: 1,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
      marginVertical: 2,
    },

    // Toolbar row above the chart.
    chartTopToolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      height: 32,
      backgroundColor: isDark ? '#121212' : '#F8FAFC',
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)',
      zIndex: 10,
    },

    // Position of the O / H / L / C box at the top left of the chart.
    chartMetaOverlay: {
      position: 'absolute',
      top: 10,
      left: 12,
      zIndex: 20,
    },

    // The O / H / L / C box: values in one row on a see-through background.
    chartMetaOhlc: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'nowrap',
      gap: 12,
      paddingHorizontal: 8,
      paddingVertical: 4,
      backgroundColor: isDark ? 'rgba(0,0,0,0.78)' : 'rgba(248,250,252,0.82)',
      borderRadius: 6,
    },

    // One letter + value pair.
    chartMetaPair: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    // Letter (O, H, L or C) in small grey text.
    chartMetaLabel: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0.3,
    },

    // Value text; its color is set per value by the screen.
    chartMetaValue: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // Toolbar layout: scroll content, button row aligned to the right, and the left group.
    inlineActionGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
    },

    toolbarScrollContent: {
      flexGrow: 1,
    },

    // Row of toolbar buttons, pushed to the right.
    toolbarButtonRow: {
      flexGrow: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      height: '100%',
      paddingRight: 12,
    },

    // Group with the symbol name and the plus button.
    toolbarLeadingGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    // Toolbar buttons: symbol name, timeframe, and square icon buttons.
    toolbarSymbolButton: {
      minHeight: 28,
      justifyContent: 'center',
    },

    // Timeframe button.
    toolbarTimeframeButton: {
      width: 38,
      height: 28,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Square icon button.
    toolbarIconButton: {
      width: 32,
      height: 28,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Thin vertical line between toolbar buttons.
    toolbarSeparator: {
      width: 1,
      height: 16,
      backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
      marginHorizontal: 6,
    },

    // Empty space that pushes the next buttons to the right.
    toolbarFlexSpacer: {
      flex: 1,
    },

    // Small red square icon box.
    redBoxIcon: {
      backgroundColor: RED,
      width: 24,
      height: 24,
      borderRadius: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Touch area and drawing canvas fill the space.
    gestureWrap: {
      flex: 1,
    },

    canvas: {
      flex: 1,
    },

    // Time axis row at the bottom, and one time label.
    xAxis: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      height: 24,
      flexDirection: 'row',
    },

    // One time label.
    xTick: {
      position: 'absolute',
      color: TEXT_MUTED,
      fontSize: FONT_SIZE.md,
      top: 4,
    },

    // Price label on the right side.
    axisLabelY: {
      position: 'absolute',
      right: 8,
      color: TEXT_MUTED,
      fontSize: FONT_SIZE.md,
    },

    // Price tag at the right edge, and its text.
    priceTagWrap: {
      position: 'absolute',
      right: 0,
      paddingHorizontal: 4,
      paddingVertical: 2,
      borderTopLeftRadius: 4,
      borderBottomLeftRadius: 4,
    },

    // Price tag text.
    priceTagText: {
      color: isDark ? '#fff' : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    // Text next to the crosshair.
    crosshairText: {
      color: isDark ? '#E2E8F0' : '#475569',
      fontSize: FONT_SIZE.sm,
    },

    // Bottom trading area under the chart, with a thin line on top.
    bottomArea: {
      backgroundColor: isDark ? '#121212' : '#FFFFFF',
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 10,
      borderTopWidth: 1,
      borderTopColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)',
    },

    // Sentiment texts: "xx% SELL" on the left in red, "xx% BUY" on the right in blue.
    sentimentLabelsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 0,
    },

    sentimentLabelSell: {
      color: RED,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0.3,
    },

    // Blue "BUY" text.
    sentimentLabelBuy: {
      color: BLUE,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0.3,
    },

    // Thin sentiment bar made of a red part and a blue part.
    sentimentBarRow: {
      flexDirection: 'row',
      height: 2,
      marginBottom: 4,
      borderRadius: 3,
      overflow: 'hidden',
      gap: 2,
    },

    // One part of the bar, and its red or blue color.
    sentimentHalf: {
      height: '100%',
      borderRadius: 3,
    },

    sentimentSell: {
      backgroundColor: RED,
    },

    sentimentBuy: {
      backgroundColor: BLUE,
    },

    // Row with the Sell and Buy buttons.
    tradeControlsRow: {
      flexDirection: 'row',
      marginHorizontal: 40,
      marginBottom: 10,
      gap: 12,
    },

    // A trade button: red for Sell, blue for Buy.
    actionBtn: {
      flex: 1,
      minWidth: 0,
      overflow: 'hidden',
      borderRadius: 10,
      padding: 4,
      paddingVertical: 4,
      borderWidth: 1,
    },

    // Red Sell button and blue Buy button (no border).
    actionBtnSell: {
      backgroundColor: RED,
      borderWidth: 0,
    },

    actionBtnBuy: {
      backgroundColor: BLUE,
      borderWidth: 0,
    },

    // Space between the two buttons (zero width; the row gap does the spacing).
    actionSpacer: {
      width: 0,
    },

    // Top line of a button: label and arrow.
    actionBtnHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 0,
    },

    // Button label text (SELL / BUY) in white.
    actionBtnLabelTitle: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 1,
    },

    actionBtnLabelSell: {
      color: '#FFFFFF',
    },

    actionBtnLabelBuy: {
      color: '#FFFFFF',
    },

    // Price under the label, with equal-width digits so it does not jump.
    actionBtnPriceText: {
      color: 'rgba(255,255,255,0.85)',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      maxWidth: '100%',
      textAlign: 'center',
      ...({ whiteSpace: 'nowrap' } as object),
    },

    // Volume (lot) box with its minus and plus buttons.
    lotSelectorBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)',
      borderRadius: 10,
      padding: 2,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)',
    },

    // Minus / plus button.
    lotStepperBtn: {
      width: 40,
      height: 20,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 6,
    },

    // "Lot:" label.
    lotLabelText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? '#64748B' : TEXT_MUTED,
    },

    // Typed volume, centred.
    lotInput: {
      flex: 1,
      color: isDark ? '#E2E8F0' : '#0F172A',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      textAlign: 'center',
      paddingVertical: 0,
    },

    // One horizontal grid line.
    gridLine: {
      position: 'absolute',
      left: 0,
      right: 0,
      height: 1,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : T.borderSubtle,
    },

    // Layer over the chart for the loading, error and "no data" messages.
    chartOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(5, 8, 16, 0.85)' : 'rgba(255, 255, 255, 0.85)',
      paddingHorizontal: 24,
      paddingVertical: 16,
    },

    // Main message text, and the smaller text under it.
    overlayText: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      marginTop: 12,
      textAlign: 'center',
    },

    // Smaller grey text under the message, at most 320 wide.
    overlaySubText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
      marginTop: 8,
      textAlign: 'center',
      maxWidth: 320,
    },

    // Row of buttons under the message (it wraps on small screens).
    overlayActions: {
      marginTop: 20,
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 10,
      maxWidth: '100%',
    },

    // One message button (Retry, Select Symbol), and its blue text.
    overlayAction: {
      minHeight: 44,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 10,
      backgroundColor: T.glass2,
      borderWidth: 1,
      borderColor: T.borderSubtle,
      justifyContent: 'center',
      maxWidth: '100%',
    },

    // Blue button text.
    overlayActionText: {
      color: BLUE,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textAlign: 'center',
    },

    // Small legend at the top left of the chart, in the style of TradingView.
    tvLegendContainer: {
      position: 'absolute',
      top: 10,
      left: 14,
      zIndex: 10,
      flexDirection: 'column',
    },

    // One legend row and the symbol title.
    tvLegendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    tvLegendSymbolTitle: {
      color: isDark ? '#D1D4DC' : '#131722',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    // Small round status sign with a short line inside.
    tvLegendStatusPill: {
      width: 14,
      height: 14,
      borderRadius: 7,
      backgroundColor: isDark ? '#1E1E1E' : '#E0E3EB',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Short line inside the status sign.
    tvLegendStatusDot: {
      width: 6,
      height: 2,
      backgroundColor: isDark ? '#D1D4DC' : '#131722',
    },

    // Legend price and change texts.
    tvLegendPriceValue: {
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
    },

    tvLegendPriceChange: {
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Small drop-down button in the legend, and its text.
    tvLegendDropdownBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderWidth: 1,
      borderColor: isDark ? '#2A2E39' : '#E2E8F0',
      borderRadius: 4,
      paddingHorizontal: 6,
      height: 22,
      gap: 4,
    },

    // Drop-down button text.
    tvLegendDropdownText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? '#D1D4DC' : '#131722',
    },

    // Bottom bar under the chart with the time ranges.
    tvBottomToolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 4,
      backgroundColor: isDark ? '#121212' : '#F8FAFC',
      borderTopWidth: 1,
      borderTopColor: isDark ? '#2A2E39' : '#E5E7EB',
    },

    // Left group of range buttons; each range button, and the chosen one.
    tvRangesLeft: {
      flexDirection: 'row',
      gap: 4,
    },

    tvRangePill: {
      paddingHorizontal: 6,
      paddingVertical: 4,
      borderRadius: 4,
    },

    tvRangePillActive: {
      backgroundColor: isDark ? '#1E1E1E' : '#E2E8F0',
    },

    // Range button text, and the chosen range text.
    tvRangeText: {
      color: isDark ? '#758696' : '#787B86',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    tvRangeTextActive: {
      color: isDark ? '#F8FAFC' : '#0F172A',
    },

    // Right group of the bottom bar: date button, clock and "auto".
    tvRangesRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    // "Date Range" text.
    tvRangeDropdownText: {
      color: isDark ? '#787B86' : '#787B86',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginRight: 2,
    },

    // Clock text.
    tvRangeTimeText: {
      color: isDark ? '#787B86' : '#787B86',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginLeft: 4,
    },

    // Blue "auto" text.
    tvRangeAutoText: {
      color: '#2962FF',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginLeft: 8,
    },
  });
}
