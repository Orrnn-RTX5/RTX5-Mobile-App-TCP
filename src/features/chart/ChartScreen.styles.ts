// =============================================================================
// FILE: ChartScreen.styles.ts
//
// What this file does:
// All the styles (look and layout) of the phone chart screen, in one big style sheet. The chart
// itself is drawn inside a WebView; these styles cover everything around and on top of it.
//
// Main groups, in order:
// 1. makeStyles: returns the style sheet for the current theme, built once for dark and once for
//    light mode and then reused.
// 2. Colour values shared by many styles (screen, chart canvas, buy blue, sell red, trade panel).
// 3. Screen frame, date picker pop-up, and the compact header: menu button, symbol name with
//    flags, OHLC row (open, high, low, close prices), toolbar buttons.
// 4. Older header parts: live price, balance, account type (demo/live) labels.
// 5. Chart body: chart container, trade receipt bar ("Buy 0.01 ... Done"), chart type menu, top
//    toolbar and the symbol/OHLC box drawn over the chart.
// 6. The trade panel (order sheet): handle, quick SL/TP chips, symbol header, order type tabs,
//    volume and price fields, slider, info rows, position picker, SL/TP block, comment field.
// 7. The number stepper pop-up, the place-order button, the small pending order preview chart, and
//    the loading/error overlay over the chart.
// 8. Bottom area: range buttons, buyer/seller sentiment bar, the Sell/Lot/Buy dock, and the lot
//    size picker.
//
// Trading words: symbol (EURUSD...), lot/volume = trade size, SL/TP = stop loss / take profit,
// pending order = an order waiting for a price, bid/ask = sell/buy price.
//
// Used by the phone chart screen (ChartScreen.native.tsx) and by a few chart components that share
// its look (trade controls, the movable symbol/OHLC box). Some tests read this file as text, so
// style names and values must keep their exact form.
// =============================================================================

// Lot picker item height, the dark/light colour sets, spacing values, React Native style tools,
// and the position of the app header's menu button (to line up the symbol name with it).
import { FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT } from './ChartScreen.constants';
import { GDark, GLight, ThemeColors } from "../../ui/theme/glass";
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TEXT_METRICS } from "../../ui/theme/index";
import { Platform, StyleSheet } from "react-native";
import { MENU_BTN_GUTTER, MENU_BUTTON_VISUAL_LEFT } from "../../ui/components/AppHeader";

// The style sheets already built for the normal dark and light colour sets, plus a WeakMap
// cache for any cloned/custom ThemeColors objects so they never leak native style registrations.
let cachedDarkChartStyles: ReturnType<typeof createChartStyles> | null = null;
let cachedLightChartStyles: ReturnType<typeof createChartStyles> | null = null;
const cachedDarkChartStylesByTheme = new WeakMap<ThemeColors, ReturnType<typeof createChartStyles>>();
const cachedLightChartStylesByTheme = new WeakMap<ThemeColors, ReturnType<typeof createChartStyles>>();

/**
 * Returns the chart style sheet for the given colours. The two normal themes are built only once
 * and then reused, so switching screens or themes does not rebuild hundreds of styles.
 */
export function makeStyles(T: ThemeColors, isDark: boolean) {
    // Normal dark theme: build once, then reuse.
    if (isDark && T === GDark) {
        return (cachedDarkChartStyles ??= createChartStyles(T, true));
    }

    // Normal light theme: build once, then reuse.
    if (!isDark && T === GLight) {
        return (cachedLightChartStyles ??= createChartStyles(T, false));
    }

    // Any other colour set: cache by ThemeColors object identity in a WeakMap.
    const cache = isDark ? cachedDarkChartStylesByTheme : cachedLightChartStylesByTheme;
    let styles = cache.get(T);
    if (!styles) {
        styles = createChartStyles(T, isDark);
        cache.set(T, styles);
    }
    return styles;
}

// Builds the whole chart style sheet for one colour set.
function createChartStyles(T: ThemeColors, isDark: boolean) {
    // Left inset of the symbol name in the compact header: lined up with the app's menu button,
    // moved 26 pixels to the left (never below 0). Also the small gap between header rows.
    const APP_HEADER_MENU_VISUAL_LEFT = MENU_BUTTON_VISUAL_LEFT;
    const COMPACT_SYMBOL_DROPDOWN_LEFT_SHIFT = 26;
    const COMPACT_SYMBOL_DROPDOWN_LEFT_INSET = Math.max(0, APP_HEADER_MENU_VISUAL_LEFT - COMPACT_SYMBOL_DROPDOWN_LEFT_SHIFT);
    const SYMBOL_OVERLAY_ROW_GAP = 1;

    // Main colours: app background, chart canvas (white in light mode), bottom area, buy blue,
    // sell red, muted text, header icon colour, and the toolbar text style.
    // Dark app chrome follows the global black screen / Quotes card palette.
    const APP_BG = T.bg;
    const CHART_CANVAS_BG = isDark ? T.bg : '#FFFFFF';
    const BLUE = T.trading.buy.primary;
    const RED = T.trading.sell.primary;
    const TEXT_MUTED = T.textMuted;
    const HEADER_CONTROL_COLOR = T.text;
    const TOOLBAR_TEXT_STYLE = { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, letterSpacing: 0 };

    // Colours of the trade panel (reason above): background, cards, soft and active fills, borders
    // and four text shades.
    // The SL/TP order sheet has many nested controls; keeping its colors in
    // one local palette prevents dark theme switches from leaving light panels
    // behind in tabs, inputs, stop levels, and stepper dialogs.
    const TRADE_SHEET_BG = isDark ? T.bg : '#FFFFFF';
    const TRADE_SHEET_PANEL = isDark ? T.glass2 : '#FFFFFF';
    const TRADE_SHEET_PANEL_SOFT = isDark ? 'rgba(255,255,255,0.045)' : '#F8FAFC';
    const TRADE_SHEET_PANEL_ACTIVE = isDark ? 'rgba(37,99,235,0.18)' : '#EEF4FF';
    const TRADE_SHEET_BLUE_SOFT = isDark ? 'rgba(37,99,235,0.18)' : '#E8F0FE';
    const TRADE_SHEET_BORDER = isDark ? 'rgba(148,163,184,0.22)' : '#E2E8F0';
    const TRADE_SHEET_BORDER_SOFT = isDark ? 'rgba(148,163,184,0.16)' : '#D7DEE7';
    const TRADE_SHEET_TEXT = isDark ? T.text : '#0F172A';
    const TRADE_SHEET_TEXT_SUB = isDark ? T.textSub : '#334155';
    const TRADE_SHEET_TEXT_MUTED = isDark ? T.textMuted : '#64748B';
    const TRADE_SHEET_TEXT_DIM = isDark ? T.textDimmed : '#6B7280';

    return StyleSheet.create({
    // Fills the free space.
    flex1: {
      flex: 1,
    },

    // Content of the chart's scroll view: grows to fill the space but may also shrink.
    chartScrollContent: {
      flexGrow: 1,
      flexShrink: 1,
      minHeight: 0,
    },

    // Same content when locked to the screen height (no scrolling, extra is cut off).
    chartScrollContentCompactLocked: {
      height: '100%',
      maxHeight: '100%',
      overflow: 'hidden',
    },

    // Dark see-through layer over everything, centring the date picker pop-up.
    calendarOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark ? 'rgba(0,0,0,0.72)' : 'rgba(0,0,0,0.3)',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 9999,
    },

    // The date picker card: rounded glass card with a soft shadow.
    calendarContainer: {
      width: '90%',
      maxWidth: 400,
      maxHeight: '88%',
      borderRadius: 20,
      overflow: 'hidden',
      backgroundColor: T.glass2,
      borderWidth: 1,
      borderColor: T.border,
      shadowColor: isDark ? '#000' : '#64748B',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: isDark ? 0.4 : 0.1,
      shadowRadius: 24,
      elevation: 8,
      padding: 4,
    },

    // The whole chart screen background.
    screen: { backgroundColor: APP_BG, paddingHorizontal: 0 },

    // Background behind the header, kept above the chart.
    headerWrapper: {
      backgroundColor: isDark ? T.bg : T.glass2,
      zIndex: 10,
    },

    // An older top bar row and its side boxes.
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingLeft: 56,
      paddingRight: 16,
      height: 40,
    },

    topBarSide: {
      width: 32,
    },

    // The compact header row at the top of the chart screen.
    /* â”€â”€ Compact Header â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    compactHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingLeft: 0,
      paddingRight: 0,
      paddingTop: 0,
      paddingBottom: 7,
      minHeight: 58,
      backgroundColor: isDark ? T.bg : T.glass2,
      borderBottomWidth: 0,
      borderBottomColor: 'transparent',
    },

    // The menu (sidebar) button on the left, lined up with the app header's menu button.
    chartHeaderMenuButton: {
      width: MENU_BTN_GUTTER,
      height: 48,
      flexShrink: 0,
      alignItems: 'flex-start',
      justifyContent: 'center',
      paddingLeft: MENU_BUTTON_VISUAL_LEFT,
    },

    // Square button for the crosshair (price/time cross).
    chartCrosshairButton: {
      width: '100%',
      height: 44,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 8,
    },

    // The symbol area in the header. Keeps a concrete numeric maxWidth and never
    // flex-shrinks its ticker down to 0px on Android Fabric / Yoga 3.x.
    symbolSection: {
      alignSelf: 'flex-start',
      maxWidth: 360,
      minHeight: 48,
      marginTop: 6,
      paddingLeft: COMPACT_SYMBOL_DROPDOWN_LEFT_INSET,
    },

    // Tight tap area wrapping only the symbol dropdown row (`SYMBOL v [CATEGORY]`)
    // so wider rows beneath it (full symbol name and OHLC readout) never stretch
    // the clickable symbol dropdown across the horizontal width of the chart.
    symbolSectionTapTarget: {
      alignSelf: 'flex-start',
      justifyContent: 'flex-start',
      minHeight: 0,
      marginTop: 0,
      marginLeft: 0,
      paddingLeft: 0,
      paddingRight: 2,
      paddingVertical: 1,
    },

    // The symbol name and details column. No negative marginLeft or
    // flexShrink collapse so Android Fabric never clips or shrinks the left edge.
    symbolSectionContent: {
      alignSelf: 'flex-start',
      maxWidth: 352,
      backgroundColor: 'transparent',
      marginLeft: 0,
      paddingLeft: 2,
      paddingRight: 6,
      paddingBottom: 2,
    },

    // Round flag of a currency (EURUSD shows two flags, the second overlapping the first).
    flagCircle: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
      backgroundColor: isDark ? '#1E1E1E' : '#F1F5F9',
    },

    flagOverlap: {
      marginLeft: -10,
    },

    // Row with the symbol name, dropdown chevron, and optional category badge.
    // Avoids percentage `maxWidth: '100%'` inside an auto-width `position: 'absolute'`
    // container so Yoga 3.x on Android Fabric never shrinks the ticker text to 0px.
    symbolNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 4,
    },

    // The symbol name text. Explicit lineHeight + TEXT_METRICS prevent Android
    // Fabric font-padding clipping, and flexShrink: 0 + numeric maxWidth guarantees
    // the ticker is never crushed to 0px beside the chevron/badge while still
    // ellipsizing ultra-long broker symbols cleanly.
    symbolText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      flexShrink: 0,
      maxWidth: 180,
      ...TEXT_METRICS,
    },

    // Small outlined badge next to the name (for example "FX") and its text.
    fxBadge: {
      backgroundColor: 'transparent',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? '#334155' : '#CBD5E1',
      paddingHorizontal: 4,
      paddingVertical: 1,
      borderRadius: 10,
      flexShrink: 0,
    },

    fxBadgeText: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Row under the name with smaller details, and its grey text.
    symbolMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 4,
      maxWidth: 260,
      marginTop: SYMBOL_OVERLAY_ROW_GAP,
    },

    symbolSubText: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      flexShrink: 0,
      maxWidth: 256,
      ...TEXT_METRICS,
    },

    // Row with the open, high, low and close prices; always stays on one single line.
    symbolOhlcRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'nowrap',
      columnGap: 4,
      marginTop: SYMBOL_OVERLAY_ROW_GAP,
      minWidth: 0,
    },

    // One label/value pair (like "H 1.0850"), the small grey label and the value. Digits have
    // equal width so they do not jump.
    symbolOhlcPair: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 0,
    },

    // The small grey letter (O, H, L, C).
    symbolOhlcLabel: {
      color: isDark ? '#64748B' : '#64748B',
      fontSize: FONT_SIZE.micro,
      lineHeight: LINE_HEIGHT.micro,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      ...TEXT_METRICS,
    },

    // The price next to it (its colour is set by the screen code).
    symbolOhlcValue: {
      fontSize: FONT_SIZE.micro,
      lineHeight: LINE_HEIGHT.micro,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      marginLeft: 1,
      ...TEXT_METRICS,
    },

    // Right part of the header that holds the toolbar buttons (it can scroll sideways).
    compactHeaderActionsViewport: {
      flex: 1,
      minWidth: 0,
      alignSelf: 'stretch',
      maxHeight: 48,
    },

    // The buttons inside it, spaced evenly with generous uniform breathing room (horizontally scrollable).
    compactHeaderActionsContent: {
      flexGrow: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      columnGap: 10,
      minHeight: 48,
      paddingLeft: 6,
      paddingRight: 14,
    },

    // Paged ScrollView content override on phone viewports: zero edge padding or inter-page gap
    // so horizontal `pagingEnabled` snaps cleanly between Page 1 (4 icons) and Page 2 (4 icons).
    compactHeaderActionsContentPaged: {
      flexGrow: 0,
      paddingLeft: 0,
      paddingRight: 0,
      columnGap: 0,
    },

    // Full-viewport horizontal toolbar page (holds 4 balanced flex-1 icon slots on phone screens).
    compactHeaderPage: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 48,
      flexShrink: 0,
    },

    // Evenly distributed slot inside a 4-icon phone toolbar page (zero overlap on 320pt..440pt).
    compactHeaderPagedSlot: {
      flex: 1,
      minWidth: 0,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Uniform 44dp button slot in the header so every toolbar option has equal spacing on wide screens.
    compactHeaderToolbarSlot: {
      width: 44,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
      borderLeftWidth: 0,
    },

    // Permanently pinned right-side 3-dot (`⋮`) More button outside the horizontal ScrollView
    // (common right-edge anchor visible in both Page 1 and Page 2).
    compactHeaderPinnedMoreSlot: {
      width: 40,
      height: 44,
      marginRight: 2,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Subtle hairline separator between the scrollable toolbar strip and the pinned right 3-dot (`⋮`).
    compactHeaderPinnedDivider: {
      width: StyleSheet.hairlineWidth,
      height: 18,
      marginLeft: 0,
      marginRight: 0,
      alignSelf: 'center',
      flexShrink: 0,
      backgroundColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)',
    },

    // A slot as wide as its text.
    compactHeaderToolbarTextSlot: {
      width: 'auto',
      alignItems: 'flex-start',
      paddingLeft: 0,
      paddingRight: 4,
    },

    // The timeframe text (for example "H1").
    compactHeaderTimeframeText: {
      color: HEADER_CONTROL_COLOR,
      ...TOOLBAR_TEXT_STYLE,
    },

    // Older header parts: the live price area in the middle.
    /* â”€â”€ Center: Live Price â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    priceSection: {
      alignItems: 'center',
      justifyContent: 'center',
      flex: 1,
    },

    // Quote area: values lined up on the right, with the price texts and a grey placeholder.
    quoteSection: {
      alignItems: 'flex-end',
      justifyContent: 'center',
    },

    // Row of quote values on the right.
    quoteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 10,
    },

    // One quote value, with equal-width digits.
    quoteValueText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // Grey colour while no price is known yet.
    quoteValuePlaceholder: {
      color: isDark ? '#94A3B8' : '#64748B',
    },

    // Big live price text, and the small price change text under it.
    livePriceText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    priceChangeText: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      marginTop: 1,
    },

    // Right side of the older header with the account balance, moved 10 pixels down.
    /* â”€â”€ Right: Balance â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    rightSection: {
      alignItems: 'flex-end',
      justifyContent: 'center',
      flex: 1,
      transform: [{ translateY: 10 }],
    },

    // Balance block: small upper-case label, the amount and the currency.
    balanceContainer: {
      alignItems: 'flex-end',
    },

    // Small upper-case "Balance" label.
    balanceLabel: {
      color: isDark ? '#64748B' : '#94A3B8',
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      marginBottom: 1,
    },

    // The balance amount.
    balanceText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // The account currency next to it.
    currencyText: {
      fontSize: FONT_SIZE.micro,
      color: isDark ? '#94A3B8' : '#64748B',
      fontWeight: FONT_WEIGHT.regular,
    },

    // Row of small header icons, and a centred title with its text.
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 3,
    },

    headerTitleContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitleText: {
      color: isDark ? '#FFFFFF' : '#0F172A',
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Small round dot for the account type: profit colour for demo, yellow/orange for live.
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

    // The account type word ("DEMO"/"LIVE") in the same colours.
    accountTypeText: {
      fontSize: FONT_SIZE.nano,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.5,
    },

    textDemo: {
      color: T.trading.profit,
    },

    textLive: {
      color: isDark ? '#FACC15' : '#D97706',
    },

    // The main body under the header.
    /* â”€â”€ Card (main body) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    card: {
      flex: 1,
      backgroundColor: 'transparent',
    },

    // The chart area: fills the space, cuts off anything outside, chart canvas colour.
    chartContainer: {
      flex: 1,
      minHeight: 0,
      overflow: 'hidden',
      backgroundColor: CHART_CANVAS_BG,
      position: 'relative',
    },

    // Row that holds the chart panes side by side (split windows). "Frozen" keeps panes at the top
    // while the size is changing.
    chartContainerRow: {
      ...StyleSheet.absoluteFillObject,
      flexDirection: 'row',
    },

    chartContainerRowFrozen: {
      alignItems: 'flex-start',
    },

    // One chart pane.
    chartViewport: {
      flex: 1,
      position: 'relative',
      overflow: 'hidden',
    },

    // Area over the chart that holds the trade receipts.
    chartTradeReceiptViewportOverlay: {
      position: 'absolute',
      overflow: 'hidden',
    },

    // Confirmed chart fills match the compact MT-style receipt shown over the
    // plot: one thin row, clear of the right-hand price scale.
    chartTradeReceiptHost: {
      position: 'absolute' as any,
      left: 0,
      right: 0,
      bottom: 16,
      alignItems: 'center',
      zIndex: 24,
      elevation: 24,
    },

    // One receipt bar: a thin card with a coloured left edge (set in the screen code) and a
    // shadow.
    chartTradeReceiptBar: {
      width: '90%',
      minWidth: 0,
      maxWidth: 230,
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? T.border : 'transparent',
      borderLeftWidth: 3,
      borderRadius: 2,
      paddingHorizontal: 10,
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.18 : 0.12,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
      elevation: 6,
      gap: 8,
    },

    // Receipt texts: symbol, side (buy/sell), volume, and the blue "Done" button on the right.
    chartTradeReceiptSymbol: {
      flex: 1.2,
      minWidth: 0,
      color: isDark ? T.text : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    // "Buy" or "Sell" (its colour is set by the screen code).
    chartTradeReceiptSide: {
      minWidth: 28,
      flexGrow: 0,
      flexShrink: 0,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    // The traded volume, centred, with equal-width digits.
    chartTradeReceiptVolume: {
      minWidth: 44,
      flexGrow: 0,
      flexShrink: 0,
      color: isDark ? T.text : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textAlign: 'center',
      fontVariant: ['tabular-nums'] as any,
    },

    // Tap area of the "Done" button at the right end of the bar.
    chartTradeReceiptDoneButton: {
      minWidth: 34,
      flexGrow: 0,
      flexShrink: 0,
      alignSelf: 'stretch',
      alignItems: 'flex-end',
      justifyContent: 'center',
    },

    // The blue "Done" text.
    chartTradeReceiptDone: {
      color: BLUE,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      textAlign: 'right',
    },

    // A tiny, almost invisible text field in the corner, kept above other views. The lot size
    // editor uses it to receive keyboard input.
    footerLotKeyboardProxyInput: {
      position: 'absolute',
      top: 1,
      left: 1,
      width: 2,
      height: 2,
      padding: 0,
      margin: 0,
      opacity: 0.01,
      color: 'transparent',
      backgroundColor: 'transparent',
      zIndex: 180,
      elevation: 0,
    },

    // Full-screen layer for the chart type menu (candles, bars, line...).
    chartTypeMenuLayer: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 48,
      elevation: 0,
    },

    // The menu card: rounded, centred, with a shadow.
    chartTypeMenuCard: {
      position: 'absolute',
      alignSelf: 'center',
      width: 228,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#D7DEE7',
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.3 : 0.12,
      shadowOffset: { width: 0, height: 10 },
      shadowRadius: 24,
      elevation: 18,
      overflow: 'hidden',
    },

    // One option row, the line between rows, and the light blue fill of the chosen option.
    chartTypeMenuOption: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 46,
      paddingHorizontal: 14,
      backgroundColor: 'transparent',
    },

    chartTypeMenuOptionDivider: {
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : '#E3E8F0',
    },

    chartTypeMenuOptionActive: {
      backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.08)',
    },

    // Icon and name of an option; the chosen one is blue.
    chartTypeMenuOptionLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flexShrink: 1,
    },

    chartTypeMenuOptionText: {
      color: isDark ? '#E5E7EB' : '#0F172A',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    chartTypeMenuOptionTextActive: {
      color: BLUE,
    },

    // Toolbar row above the chart with a thin top line.
    chartTopToolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      paddingHorizontal: 4,
      paddingVertical: 3,
      marginTop: 8,
      backgroundColor: isDark ? T.bg : '#F8FAFC',
      borderBottomWidth: 0,
      borderBottomColor: 'transparent',
      borderTopWidth: 1,
      borderTopColor: isDark ? 'rgba(255,255,255,0.05)' : '#E3E8F0',
    },

    // The movable symbol/OHLC box over the top-left of the chart.
    chartMetaOverlay: {
      position: 'absolute' as any,
      top: 0,
      left: 0,
      zIndex: 30,
      elevation: 24,
    },

    // The symbol tap area drawn over the chart. Explicit numeric maxWidth +
    // flex-start alignment prevents UNDEFINED-width Yoga shrink collapse on Android.
    chartOverlaySymbolSection: {
      position: 'absolute' as any,
      top: 16,
      left: 8,
      maxWidth: 360,
      alignItems: 'flex-start',
      zIndex: 20,
      elevation: 10,
    },

    // The OHLC values over the chart on a see-through background, one label/value pair each.
    chartMetaOhlc: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'nowrap',
      gap: 12,
      paddingHorizontal: 8,
      paddingVertical: 4,
      backgroundColor: isDark ? 'rgba(8,11,17,0.78)' : 'rgba(248,250,252,0.82)',
      borderRadius: 6,
    },

    // One label/value pair.
    chartMetaPair: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    // Small grey label.
    chartMetaLabel: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0.3,
    },

    // The value, with equal-width digits.
    chartMetaValue: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    // A row of inline buttons.
    inlineActionGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
    },

    // Toolbar row: equal slots, each slot after the first with a thin line on its left.
    toolbarButtonRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'stretch',
      width: '100%',
    },

    // The first slot (no line on its left).
    toolbarSlotFirst: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Every other slot, with a thin line on its left.
    toolbarSlot: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      borderLeftWidth: 1,
      borderLeftColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
    },

    // Toolbar buttons: symbol, timeframe, combined button and icon button (44 pixels, easy to
    // tap).
    toolbarSymbolButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 28,
      paddingHorizontal: 6,
    },

    // Timeframe button.
    toolbarTimeframeButton: {
      width: '100%',
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 0,
      justifyContent: 'center',
    },

    // Button with an icon and a short text.
    toolbarComboButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      height: 26,
      paddingHorizontal: 2,
      justifyContent: 'center',
    },

    // Icon-only button.
    toolbarIconButton: {
      width: '100%',
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The trade button in the toolbar; dimmed when trading is locked.
    toolbarTradeButton: {
      width: '100%',
      minWidth: 44,
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      paddingHorizontal: 0,
    },

    // Allows the unified Pending Order & SL/TP button to share equal 25% slot width inside the
    // 4-icon phone toolbar page without overflowing narrow 320pt/360dp viewports.
    toolbarTradeButtonCompact: {
      minWidth: 0,
    },

    toolbarTradeButtonLocked: {
      opacity: 0.58,
    },

    // Buttons at the end of the toolbar, a short vertical separator, and a flexible spacer.
    toolbarTrailingGroup: {
      flexDirection: 'row',
      alignItems: 'center',
    },

    toolbarSeparator: {
      width: 1,
      height: 16,
      backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
      marginHorizontal: 4,
    },

    toolbarFlexSpacer: {
      flex: 1,
    },

    // Small red square behind an icon.
    redBoxIcon: {
      backgroundColor: RED,
      width: 24,
      height: 24,
      borderRadius: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Full-screen layer for the trade panel. The panel sits at the bottom.
    chartTradeSheetLayer: {
      ...StyleSheet.absoluteFillObject,
      justifyContent: 'flex-end',
      zIndex: 120,
      elevation: 0,

      // Collapsed and hidden modes keep the full-height sheet mounted and
      // translate it below this host. The normal Chart host is portaled above
      // app tabs and ends at the system-safe boundary; clip animation there.
      overflow: 'hidden',
    },

    // Light dark layer behind the open trade panel.
    chartTradeSheetBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0,0,0,0.18)',
    },

    // The trade panel (order sheet) itself: rounded top corners and a thin top border.
    // On iOS, keep shadowOpacity/shadowRadius at 0 so Core Animation never runs an
    // offscreen alpha shadow pass over the full animated sheet on every 120Hz frame.
    chartTradeSheet: {
      backgroundColor: TRADE_SHEET_BG,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderTopWidth: 1,
      borderColor: TRADE_SHEET_BORDER,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -8 },
      shadowOpacity: Platform.OS === 'ios' ? 0 : (isDark ? 0.35 : 0.2),
      shadowRadius: Platform.OS === 'ios' ? 0 : 16,
      elevation: 24,
    },

    // Pending order layout: flat panel with square corners and no shadow.
    chartTradeSheetPending: {
      backgroundColor: TRADE_SHEET_BG,
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
      borderTopWidth: 0,
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0,
    },

    // Frame that holds the panel at the bottom of the chart, a little wider than the screen; the
    // overlay version is exactly as wide as the screen.
    chartTradeSheetFrame: {
      position: 'absolute',
      left: -8,
      right: -8,
      bottom: 0,
      zIndex: 40,
      elevation: 40,
    },

    chartTradeSheetOverlayFrame: {
      left: 0,
      right: 0,
    },

    // Panel drawn inside the page (not floating): rounded top, space above and below. The floating
    // version fills the space with no extra margins.
    chartTradeSheetInline: {
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      marginTop: 10,
      marginBottom: 14,
      overflow: 'hidden',
    },

    chartTradeSheetInlineFloating: {
      flex: 1,
      marginTop: 0,
      marginBottom: 0,
    },

    // The top strip of the panel that the user drags to open or close it, in normal, pending and
    // compact sizes, plus a small spacer under it.
    chartTradeSheetDragRegion: {
      backgroundColor: TRADE_SHEET_BG,
      paddingTop: 2,
    },

    chartTradeSheetDragRegionPending: {
      backgroundColor: TRADE_SHEET_BG,
    },

    chartTradeSheetDragRegionCompact: {
      minHeight: 9,
    },

    chartTradeSheetDragSpacer: {
      height: 4,
      backgroundColor: TRADE_SHEET_BG,
    },

    // Scrolling content of the panel, and the drag surface used while the panel is collapsed.
    chartTradeSheetContent: {
      flexGrow: 1,
      paddingBottom: 14,
    },

    chartTradeSheetContentScroll: {
      flex: 1,
      minHeight: 0,
    },

    chartTradeSheetCollapsedDragSurface: {
      flex: 1,
      minHeight: 0,
    },

    // Area around the small grab handle; smaller in compact mode.
    chartTradeSheetHandleWrap: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 30,
      paddingTop: 8,
      paddingBottom: 6,
    },

    chartTradeSheetHandleWrapCompact: {
      minHeight: 8,
      paddingTop: 1,
      paddingBottom: 1,
    },

    // The grab handle: a short rounded grey bar (smaller in compact mode).
    chartTradeSheetHandle: {
      width: 52,
      height: 5,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(148,163,184,0.5)' : '#CBD5E1',
    },

    chartTradeSheetHandleCompact: {
      width: 44,
      height: 4,
    },

    // Quick bar at the top of the panel; it can show only its buttons, pushed to the right.
    chartTradeQuickBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingBottom: 6,
      gap: 10,
    },

    chartTradeQuickBarActionsOnly: {
      justifyContent: 'flex-end',
    },

    // Group of quick buttons.
    chartTradeQuickActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    // Circular SL / TP quick buttons: SL uses warm orange outline & filled active state;
    // TP uses emerald green outline & filled active state. Text turns white when active.
    chartTradeQuickChip: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      backgroundColor: 'transparent',
    },

    // SL chip: warm amber-orange outline.
    chartTradeQuickChipSl: {
      borderColor: isDark ? '#EC7017' : '#D95F08',
    },

    // SL chip when on: solid amber-orange fill.
    chartTradeQuickChipSlActive: {
      borderColor: isDark ? '#C46315' : '#EC7017',
      backgroundColor: isDark ? '#C46315' : '#EC7017',
    },

    // TP chip: emerald green outline.
    chartTradeQuickChipTp: {
      borderColor: isDark ? '#36B34B' : '#1F9D45',
    },

    // TP chip when on: solid emerald green fill.
    chartTradeQuickChipTpActive: {
      borderColor: isDark ? '#389448' : '#2E9E43',
      backgroundColor: isDark ? '#389448' : '#2E9E43',
    },

    // Chip text: orange for SL, green for TP when inactive; white when active.
    chartTradeQuickChipText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      color: TRADE_SHEET_TEXT_SUB,
      letterSpacing: 0,
    },

    chartTradeQuickChipTextSl: {
      color: isDark ? '#EC7017' : '#D95F08',
    },

    chartTradeQuickChipTextTp: {
      color: isDark ? '#36B34B' : '#1F9D45',
    },

    chartTradeQuickChipTextActive: {
      color: '#FFFFFF',
    },

    // Clean borderless expand / collapse arrow button.
    chartTradeQuickExpandButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },

    // Clean borderless button that cancels and closes the active draft trade panel.
    chartTradeQuickCancelButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 0,
      backgroundColor: 'transparent',
    },

    // Panel header row with the symbol on the left (no line under it), with smaller pending and
    // compact versions.
    chartTradeSheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 8,
      gap: 12,
    },

    // Header in the pending layout: a bit less space.
    chartTradeSheetHeaderPending: {
      paddingTop: 8,
      paddingBottom: 6,
    },

    // Header in compact mode: almost no space.
    chartTradeSheetHeaderCompact: {
      paddingTop: 1,
      paddingBottom: 1,
    },

    // Symbol block in the header, its tap button and its row.
    chartTradeSheetSymbolBlock: {
      flex: 1,
      minWidth: 0,
      paddingRight: 10,
    },

    // Less right space in compact mode.
    chartTradeSheetSymbolBlockCompact: {
      paddingRight: 4,
    },

    // Tap area of the symbol (opens the symbol picker).
    chartTradeSheetSymbolButton: {
      alignSelf: 'flex-start',
    },

    // Symbol name with its arrow icon.
    chartTradeSheetSymbolRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    // Symbol name in blue, and the small grey details under it.
    chartTradeSheetSymbolText: {
      color: BLUE,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
      flexShrink: 0,
      maxWidth: 160,
      ...TEXT_METRICS,
    },

    chartTradeSheetSymbolMeta: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
      ...TEXT_METRICS,
    },

    // Short text of the chosen order type, and the grey instrument details line.
    chartTradeOrderTypeSummary: {
      color: TRADE_SHEET_TEXT_SUB,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
    },

    chartTradeInstrumentMeta: {
      color: TRADE_SHEET_TEXT_DIM,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      paddingHorizontal: 16,
      paddingBottom: 6,
    },

    // Sideways scroll area for the order type tabs (Market Execution, Buy Limit, ...).
    chartTradeTypeTabsScroll: {
      flexGrow: 0,
      flexShrink: 0,
      minHeight: 44,
      maxHeight: 48,
    },

    chartTradeTypeTabsScrollPending: {
      minHeight: 44,
      maxHeight: 48,
      marginTop: 0,
    },

    // Body of the panel with its fields; the pending layout has wider side space.
    chartTradeSheetBody: {
      paddingHorizontal: 16,
      gap: 10,
    },

    chartTradeSheetBodyPending: {
      paddingHorizontal: 28,
      gap: 10,
    },

    // Volume card: a bordered box with the volume on one side and the unit on the other.
    chartTradeVolumeCard: {
      flexDirection: 'row',
      alignItems: 'stretch',
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      borderRadius: 8,
      backgroundColor: TRADE_SHEET_PANEL,
      minHeight: 48,
      marginTop: 6,
    },

    chartTradeVolumeCardPending: {
      minHeight: 58,
      borderRadius: 8,
      borderColor: TRADE_SHEET_BORDER_SOFT,
    },

    // The volume half of the card, and the unit half (at least 112 pixels wide).
    chartTradeVolumeSide: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 10,
    },

    // More side space in the pending layout.
    chartTradeVolumeSidePending: {
      paddingHorizontal: 16,
    },

    // The unit half of the volume card.
    chartTradeVolumeUnitSide: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 10,
      minWidth: 112,
      gap: 6,
    },

    // Wider unit half in the pending layout.
    chartTradeVolumeUnitSidePending: {
      paddingHorizontal: 14,
      minWidth: 128,
      gap: 6,
    },

    // Thin line between the two halves, the group of value and buttons, and the stacked up/down
    // buttons.
    chartTradeVolumeDivider: {
      width: 1,
      backgroundColor: TRADE_SHEET_BORDER,
    },

    chartTradeVolumeValueGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    chartTradeStepperStack: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: 0,
    },

    // Small grey card label and the bold value with equal-width digits.
    chartTradeCardLabel: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Bigger label in the pending layout.
    chartTradeCardLabelPending: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    // Bold value with equal-width digits.
    chartTradeCardValue: {
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    // Bigger value in the pending layout.
    chartTradeCardValuePending: {
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // Price card (for example the order price). In the pending layout it has a red left edge and
    // is taller.
    chartTradePriceCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      borderRadius: 8,
      backgroundColor: TRADE_SHEET_PANEL,
      paddingHorizontal: 14,
      minHeight: 48,
    },

    // Pending layout: red left edge.
    chartTradePriceCardPending: {
      borderColor: TRADE_SHEET_BORDER_SOFT,
      borderLeftWidth: 3,
      borderLeftColor: isDark ? 'rgba(248,113,113,0.54)' : '#EF4444',
      backgroundColor: TRADE_SHEET_PANEL,
    },

    // Pending layout: taller card.
    chartTradePriceCardPendingMt: {
      minHeight: 58,
      borderRadius: 8,
      borderColor: TRADE_SHEET_BORDER_SOFT,
    },

    // Underlined blue link text inside the panel.
    chartTradeMetaLink: {
      color: '#2563EB',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      textDecorationLine: 'underline',
    },

    chartTradeMetaLinkPending: {
      fontSize: FONT_SIZE.base,
      textDecorationLine: 'underline',
    },

    // The row of order type tabs.
    chartTradeTypeTabs: {
      paddingHorizontal: 14,
      paddingTop: 5,
      paddingBottom: 5,
      gap: 6,
      alignItems: 'center',
      minHeight: 44,
    },

    chartTradeTypeTabsPending: {
      paddingHorizontal: 16,
      paddingTop: 5,
      paddingBottom: 5,
      gap: 6,
      minHeight: 44,
    },

    // One order type tab: clean borderless horizontal text tab.
    chartTradeTypeTab: {
      flexShrink: 0,
      minHeight: 34,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 0,
      borderRadius: 8,
      borderColor: 'transparent',
      backgroundColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Pending layout tab: fixed width, 148 pixels.
    chartTradeTypeTabPending: {
      height: 38,
      minWidth: 148,
      width: 148,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 8,
      borderColor: 'transparent',
      backgroundColor: 'transparent',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The Market Execution tab in the pending layout: a bit narrower.
    chartTradeTypeTabPendingMarketExecution: {
      minWidth: 132,
      width: 132,
      paddingHorizontal: 10,
    },

    // Active tab stays clean and borderless; color accent is applied on the tab text.
    chartTradeTypeTabActive: {
      borderColor: 'transparent',
      backgroundColor: 'transparent',
    },

    chartTradeTypeTabPendingActive: {
      borderColor: 'transparent',
      backgroundColor: 'transparent',
    },

    // A tab that cannot be used right now: dimmed, with room for a lock icon.
    chartTradeTypeTabLocked: {
      flexDirection: 'row',
      gap: 6,
      opacity: 0.58,
    },

    // Tab texts: grey by default, blue when chosen, and sized to fit when locked.
    chartTradeTypeTabText: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    // Tab text in the pending layout, centred.
    chartTradeTypeTabTextPending: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textAlign: 'center',
      width: '100%',
    },

    // Smaller text for the Market Execution tab.
    chartTradeTypeTabTextPendingMarketExecution: {
      fontSize: FONT_SIZE.md,
    },

    // Blue text on the chosen tab (sell tabs override to red inline).
    chartTradeTypeTabTextActive: {
      color: isDark ? '#3183FF' : '#2563EB',
    },

    // Blue text on the chosen tab in the pending layout.
    chartTradeTypeTabTextPendingActive: {
      color: isDark ? '#3183FF' : '#1D6DE8',
    },

    // Text of a locked tab, sized to fit next to the lock icon.
    chartTradeTypeTabTextLocked: {
      width: 'auto',
      flexShrink: 1,
    },

    // A rounded card around a group of fields.
    chartTradeCard: {
      marginHorizontal: 12,
      backgroundColor: TRADE_SHEET_PANEL,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER,
      padding: 14,
      gap: 12,
    },

    // One field row inside a card: label on the left, controls on the right.
    chartTradeFieldRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    // Field label text, and the group of controls on the right.
    chartTradeFieldLabel: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    chartTradeFieldRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    // Small square plus/minus button.
    chartTradeStepperBtn: {
      width: 28,
      height: 28,
      borderRadius: 8,
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Small button that opens the number stepper pop-up (taller and without a border in the
    // pending layout), and its stacked up/down icons.
    chartTradeStepperLaunchButton: {
      width: 26,
      height: 28,
      borderRadius: 6,
      backgroundColor: TRADE_SHEET_PANEL,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Pending layout: taller, no border, no fill.
    chartTradeStepperLaunchButtonPending: {
      width: 22,
      height: 42,
      borderWidth: 0,
      borderColor: 'transparent',
      backgroundColor: 'transparent',
    },

    // Up and down icons stacked closely.
    chartTradeStepperLaunchIconStack: {
      alignItems: 'center',
      justifyContent: 'center',
      gap: -2,
    },

    // The volume text field: centred bold digits in a bordered box (bigger in the pending layout).
    chartTradeVolumeInput: {
      minWidth: 68,
      height: 34,
      paddingHorizontal: 10,
      paddingVertical: 0,
      borderRadius: 8,
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER,
      textAlign: 'center',
      textAlignVertical: 'center',
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    // Bigger volume field in the pending layout.
    chartTradeVolumeInputPending: {
      minWidth: 78,
      height: 42,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
    },

    // The price text field: bold digits aligned to the right. In the pending layout the price is
    // red.
    chartTradePriceInput: {
      minWidth: 100,
      height: 32,
      paddingVertical: 0,
      textAlign: 'right',
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    // Red price text in the pending layout.
    chartTradePriceInputPending: {
      color: isDark ? '#FCA5A5' : '#DC2626',
    },

    // Wider and bigger red price in the pending layout.
    chartTradePriceInputPendingMt: {
      minWidth: 112,
      fontSize: FONT_SIZE.titleSm,
      color: isDark ? '#FCA5A5' : '#DC2626',
    },

    // Small grey text after a field (for example a unit).
    chartTradeFieldSuffix: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    // The volume slider: touch area, thin light blue track and the blue filled part.
    chartTradeSliderTouch: {
      position: 'relative',
      height: 32,
      justifyContent: 'center',
      marginHorizontal: 10,
    },

    // The thin light blue track.
    chartTradeSliderTrack: {
      height: 3,
      borderRadius: 2,
      backgroundColor: isDark ? 'rgba(59,130,246,0.22)' : '#DBEAFE',
      overflow: 'visible',
    },

    // The blue part of the track up to the handle.
    chartTradeSliderFill: {
      height: 3,
      borderRadius: 2,
      backgroundColor: '#3B82F6',
    },

    // The round slider handle: blue with a ring in the panel colour and a small shadow.
    chartTradeSliderThumb: {
      position: 'absolute',
      top: 7,
      width: 18,
      height: 18,
      borderRadius: 9,
      backgroundColor: '#3B82F6',
      borderWidth: 3,
      borderColor: TRADE_SHEET_BG,
      shadowColor: '#000',
      shadowOpacity: 0.15,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
      elevation: 2,
    },

    // Row of small info cards (for example margin and spread), and its grey text.
    chartTradeMetaRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 6,
      marginTop: 0,
    },

    chartTradeMetaText: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    // One small info card with a label and a bold value.
    chartTradeMetricCard: {
      flex: 1,
      minWidth: 0,
      minHeight: 48,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
      paddingHorizontal: 8,
      paddingVertical: 7,
      justifyContent: 'center',
      gap: 3,
    },

    // Small label of an info card.
    chartTradeMetricLabel: {
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Bold value of an info card, with equal-width digits.
    chartTradeMetricValue: {
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.sm,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    // Summary text in the info row, its bold value, and the pending layout versions.
    chartTradeMetaSummary: {
      flex: 1,
      textDecorationLine: 'none',
    },

    chartTradeMetaSummaryValue: {
      color: TRADE_SHEET_TEXT,
      fontWeight: FONT_WEIGHT.bold,
    },

    chartTradeMetaRowPending: {
      marginTop: 0,
    },

    chartTradeMetaTextPending: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.sm,
    },

    // Position picker: choose which open trade an action is for. The items wrap onto new lines.
    chartTradePositionSelector: {
      gap: 7,
      marginTop: 2,
    },

    chartTradePositionSelectorList: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
    },

    // One position item; the chosen one has a blue border and light blue fill.
    chartTradePositionSelectorItem: {
      minWidth: 132,
      minHeight: 48,
      flexGrow: 1,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
      paddingHorizontal: 10,
      paddingVertical: 7,
      justifyContent: 'center',
      gap: 2,
    },

    chartTradePositionSelectorItemSelected: {
      borderColor: BLUE,
      backgroundColor: isDark ? 'rgba(37,99,235,0.18)' : '#E8F0FF',
    },

    // Ticket number of the position (blue when chosen), its grey details and a red error text.
    chartTradePositionSelectorTicket: {
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Blue ticket number on the chosen item.
    chartTradePositionSelectorTicketSelected: {
      color: isDark ? '#93C5FD' : '#1D4ED8',
    },

    // Grey details of the position.
    chartTradePositionSelectorMeta: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Red error text under the picker.
    chartTradePositionSelectorError: {
      color: isDark ? '#FCA5A5' : '#B91C1C',
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
    },

    // Header of the SL/TP (protection) block: small grey line above a bold title.
    chartTradeProtectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 38,
      paddingHorizontal: 2,
      marginTop: 2,
    },

    // The two title lines.
    chartTradeProtectionTitleGroup: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },

    // Small grey line above the title.
    chartTradeProtectionEyebrow: {
      color: TRADE_SHEET_TEXT_DIM,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Bold title.
    chartTradeProtectionTitle: {
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    // Status pill of the SL/TP block: grey when off, tinted with the profit colour when on.
    chartTradeProtectionStatus: {
      minWidth: 52,
      minHeight: 26,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 9,
    },

    // Pill tinted with the profit colour when SL/TP is on.
    chartTradeProtectionStatusActive: {
      borderColor: isDark ? `${T.trading.profit}60` : T.upGlow,
      backgroundColor: isDark ? T.upGlow : T.upGlow,
    },

    // Pill text: grey, or green when on.
    chartTradeProtectionStatusText: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    chartTradeProtectionStatusTextActive: {
      color: isDark ? '#86EFAC' : '#15803D',
    },

    // Button that adds SL/TP: bordered box (taller in the pending layout).
    chartTradeStopButton: {
      minHeight: 48,
      borderRadius: 8,
      backgroundColor: TRADE_SHEET_PANEL,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(96,165,250,0.28)' : '#C7D7F4',
      paddingHorizontal: 12,
      justifyContent: 'center',
    },

    chartTradeStopButtonPending: {
      minHeight: 54,
      borderRadius: 8,
      backgroundColor: TRADE_SHEET_PANEL,
    },

    // Its content row, the small light blue icon box, and the blue text.
    chartTradeStopButtonContent: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      minWidth: 0,
    },

    // Small light blue icon box.
    chartTradeStopButtonIcon: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: TRADE_SHEET_BLUE_SOFT,
    },

    // Blue button text.
    chartTradeStopButtonText: {
      flex: 1,
      color: '#2563EB',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    // Bigger text in the pending layout.
    chartTradeStopButtonTextPending: {
      fontSize: FONT_SIZE.xl,
    },

    // The SL/TP block with its fields.
    chartTradeStopsBlock: {
      gap: 10,
    },

    // Switch that picks how SL/TP is entered (for example price or points). The chosen tab is
    // white with a blue border and blue text.
    chartTradeStopUnitRow: {
      flexDirection: 'row',
      gap: 4,
      padding: 3,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
    },

    // One tab of the switch.
    chartTradeStopUnitTab: {
      flex: 1,
      minHeight: 30,
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
      borderRadius: 6,
      paddingVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The chosen tab: white with a blue border.
    chartTradeStopUnitTabActive: {
      backgroundColor: TRADE_SHEET_PANEL,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(96,165,250,0.34)' : '#BFD3F7',
    },

    // Tab text: grey, or bold blue when chosen.
    chartTradeStopUnitTabText: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    chartTradeStopUnitTabTextActive: {
      color: '#2563EB',
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Row with the SL card and the TP card side by side.
    chartTradeStopPairRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 8,
    },

    // One SL or TP card; faded when that level is off.
    chartTradeStopPairCard: {
      flex: 1,
      minWidth: 0,
      minHeight: 86,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      backgroundColor: TRADE_SHEET_PANEL,
      paddingHorizontal: 12,
      paddingVertical: 10,
      justifyContent: 'space-between',
      gap: 6,
    },

    chartTradeStopPairCardInactive: {
      opacity: 0.72,
    },

    // Card header row. SL cards have a red border, TP cards one in the profit colour.
    chartTradeStopPairHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 30,
      gap: 8,
    },

    chartTradeStopPairCardSl: {
      borderColor: isDark ? 'rgba(248,113,113,0.24)' : '#F5C7C7',
    },

    chartTradeStopPairCardTp: {
      borderColor: isDark ? `${T.trading.profit}60` : T.upGlow,
    },

    // Small square badge: light red for SL, a light profit-colour tint for TP.
    chartTradeStopPairBadge: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },

    chartTradeStopPairBadgeSl: {
      backgroundColor: isDark ? 'rgba(239,68,68,0.14)' : '#FEE2E2',
    },

    chartTradeStopPairBadgeTp: {
      backgroundColor: isDark ? T.upGlow : T.upGlow,
    },

    // Card label, the big price value, and a dimmed value when not set.
    chartTradeStopPairLabel: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    chartTradeStopPairValue: {
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.title,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    chartTradeStopPairValueMuted: {
      color: TRADE_SHEET_TEXT_DIM,
    },

    // Small lock button on the card; light blue when locked.
    chartTradeStopPairLock: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
    },

    chartTradeStopPairLockActive: {
      backgroundColor: TRADE_SHEET_BLUE_SOFT,
    },

    // A centred SL/TP price value.
    chartTradeStopValue: {
      minWidth: 96,
      textAlign: 'center',
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    // Info row (for example expiration): bordered box with a label on the left and a blue value on
    // the right. Pending layout versions are a bit larger.
    chartTradeInfoRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 42,
      gap: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER_SOFT,
      backgroundColor: TRADE_SHEET_PANEL,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },

    // Bigger info row in the pending layout.
    chartTradeInfoRowPending: {
      minHeight: 46,
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },

    // Info row label on the left.
    chartTradeInfoLabel: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      minWidth: 82,
      letterSpacing: 0,
    },

    // Bigger, darker label in the pending layout.
    chartTradeInfoLabelPending: {
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.base,
      minWidth: 104,
    },

    // Blue value on the right.
    chartTradeInfoValue: {
      flex: 1,
      color: '#2563EB',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textAlign: 'right',
    },

    // Bigger value in the pending layout.
    chartTradeInfoValuePending: {
      fontSize: FONT_SIZE.lg,
      color: '#1D6DE8',
    },

    // The comment text field, in blue.
    chartTradeCommentInput: {
      flex: 1,
      minHeight: 32,
      color: '#2563EB',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      paddingVertical: 0,
    },

    // The order comment block (a short note saved with the order), and its pending layout version.
    chartTradeCommentBlock: {
      gap: 6,
      paddingVertical: 0,
      marginTop: 0,
    },

    chartTradeCommentBlockPending: {
      gap: 0,
      paddingVertical: 0,
      marginTop: 0,
    },

    // The comment row while it is being edited: blue border and light blue fill.
    chartTradeCommentInfoRowActive: {
      borderRadius: 8,
      borderColor: isDark ? 'rgba(96,165,250,0.38)' : '#BFD3F7',
      backgroundColor: TRADE_SHEET_PANEL_ACTIVE,
    },

    // Comment label, the comment text on the right, the blue "add comment" hint, and the blue text
    // while editing.
    chartTradeCommentInlineLabel: {
      minWidth: 82,
    },

    // The saved comment text on the right.
    chartTradeCommentInlineValue: {
      flex: 1,
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'right',
    },

    // Blue hint when there is no comment yet.
    chartTradeCommentInlinePlaceholder: {
      color: '#2563EB',
      fontWeight: FONT_WEIGHT.regular,
    },

    // Blue text while the comment is being edited.
    chartTradeCommentInlineValueActive: {
      color: '#2563EB',
      fontWeight: FONT_WEIGHT.regular,
    },

    // Comment editor inside the panel: sits directly inside the outer Comment card with no
    // duplicate inner box/border layer, matching the 42px row height of Expiration / SL / TP.
    chartTradeCommentEditorInlineRow: {
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    // Transparent wrapper so the TextInput shares the outer Comment card's single background/border.
    chartTradeCommentEditorInlineInputWrap: {
      flex: 1,
      minHeight: 42,
      borderWidth: 0,
      backgroundColor: 'transparent',
      justifyContent: 'center',
      paddingHorizontal: 0,
    },

    // The text field.
    chartTradeCommentEditorInlineInput: {
      flex: 1,
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      paddingVertical: 0,
      backgroundColor: 'transparent',
    },

    // Compact confirm button neatly centered inside the 42px Comment card.
    chartTradeCommentEditorInlineSubmit: {
      width: 30,
      height: 30,
      borderRadius: 7,
      backgroundColor: TRADE_SHEET_PANEL_ACTIVE,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(96,165,250,0.32)' : '#DBEAFE',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Borderless transparent state when empty so no duplicate inner box appears inside the card.
    chartTradeCommentEditorInlineSubmitDisabled: {
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
    },

    // Comment editor docked above the keyboard: the row, the text box, the text field, and the
    // confirm button (grey when there is nothing to save).
    chartTradeCommentDock: {
      paddingHorizontal: 4,
    },

    // Row with the text box and the confirm button.
    chartTradeCommentEditorRow: {
      minHeight: 46,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    // Bordered box around the text field.
    chartTradeCommentEditorInputWrap: {
      flex: 1,
      minHeight: 46,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER,
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
      justifyContent: 'center',
      paddingHorizontal: 8,
    },

    // The text field.
    chartTradeCommentEditorInput: {
      flex: 1,
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      paddingVertical: 0,
    },

    // Square light blue confirm button.
    chartTradeCommentEditorSubmit: {
      width: 46,
      minHeight: 46,
      borderRadius: 7,
      backgroundColor: TRADE_SHEET_PANEL_ACTIVE,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(96,165,250,0.32)' : '#DBEAFE',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Grey confirm button when it cannot be used.
    chartTradeCommentEditorSubmitDisabled: {
      backgroundColor: TRADE_SHEET_PANEL_SOFT,
      borderColor: TRADE_SHEET_BORDER,
    },

    // Number stepper pop-up: a dark see-through layer that centres the card.
    stepperModalLayer: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark ? 'rgba(0,0,0,0.62)' : 'rgba(15,23,42,0.35)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },

    // The stepper card: rounded, at most 360 pixels wide, with a shadow.
    stepperModalCard: {
      width: '88%',
      maxWidth: 360,
      backgroundColor: TRADE_SHEET_PANEL,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: TRADE_SHEET_BORDER,
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 6,
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
      elevation: 18,
    },

    // Grey title at the top of the card.
    stepperModalTitle: {
      textAlign: 'center',
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 8,
    },

    // Middle row: minus button, the value stack, plus button.
    stepperModalBody: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 6,
    },

    // The value stack: the current value with a line, and faded neighbour values above and below.
    stepperModalStack: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 14,
    },

    stepperModalDivider: {
      width: '72%',
      height: 1,
      backgroundColor: TRADE_SHEET_TEXT,
      marginVertical: 6,
    },

    // The big current value, and the text field version of it.
    stepperModalMain: {
      color: TRADE_SHEET_TEXT,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    stepperModalMainInput: {
      width: '82%',
      minHeight: 34,
      paddingHorizontal: 0,
      paddingVertical: 0,
      textAlign: 'center',
      textAlignVertical: 'center',
      lineHeight: 28,
    },

    // Faded neighbour values, the small "drag" hint text, and the frame around the chosen wheel
    // row.
    stepperModalGhost: {
      color: isDark ? '#475569' : '#CBD5E1',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    stepperModalDragHint: {
      color: TRADE_SHEET_TEXT_MUTED,
      fontSize: FONT_SIZE.sm,
      textAlign: 'center',
      marginTop: 6,
    },

    stepperModalWheelSelection: {
      borderColor: TRADE_SHEET_BORDER,
    },

    // Red minus button and its text.
    stepperModalMinus: {
      width: 52,
      height: 44,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(239,68,68,0.18)' : '#FEE2E2',
      alignItems: 'center',
      justifyContent: 'center',
    },

    stepperModalMinusText: {
      color: '#EF4444',
      fontSize: FONT_SIZE.hero,
      fontWeight: FONT_WEIGHT.bold,
      lineHeight: 28,
    },

    // Blue plus button and its text.
    stepperModalPlus: {
      width: 52,
      height: 44,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(37,99,235,0.2)' : '#DBEAFE',
      alignItems: 'center',
      justifyContent: 'center',
    },

    stepperModalPlusText: {
      color: '#2563EB',
      fontSize: FONT_SIZE.hero,
      fontWeight: FONT_WEIGHT.bold,
      lineHeight: 26,
    },

    // Bottom row with the blue Cancel and OK texts on the right.
    stepperModalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 22,
      paddingTop: 8,
      paddingBottom: 6,
    },

    // Blue "Cancel" text.
    stepperModalCancel: {
      color: '#2563EB',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.4,
    },

    // Bold blue "OK" text.
    stepperModalOk: {
      color: '#2563EB',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.4,
    },

    // The place-order button across the full width. Its colour is set by the screen code.
    chartTradePlaceButton: {
      minHeight: 48,
      borderRadius: 12,
      width: '100%',
      alignSelf: 'stretch',
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 6,
    },

    // The same button when it cannot be used: theme-aware muted surface so dark mode never flashes a bright bar.
    chartTradePlaceButtonDisabled: {
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : '#DEDEDF',
      marginTop: 6,
    },

    // White centred button text.
    chartTradePlaceButtonText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      width: '100%',
      textAlign: 'center',
    },

    chartTradePlaceButtonTextDisabled: {
      color: isDark ? 'rgba(255, 255, 255, 0.38)' : '#A5A7AB',
      fontSize: FONT_SIZE.titleSm,
    },

    // Horizontal footer row placing a secondary Cancel draft button beside "Place <Order Type>".
    chartTradePendingActionRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 10,
      marginTop: 8,
    },

    chartTradeCancelPendingButton: {
      minHeight: 48,
      minWidth: 96,
      paddingHorizontal: 16,
      borderRadius: 12,
      borderWidth: 0,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.06)',
      alignItems: 'center',
      justifyContent: 'center',
    },

    chartTradeCancelPendingButtonText: {
      color: TRADE_SHEET_TEXT_SUB,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    chartTradePlaceButtonFlex: {
      flex: 1,
      width: undefined,
      marginTop: 0,
    },

    // Compact strip inside the Chart Trade Sheet listing placed pending orders or active SL/TP
    // on the current symbol with immediate 1-tap cancel buttons.
    // The small pending order preview chart inside the panel, stretched to the panel edges.
    chartTradeMiniPreview: {
      marginTop: 16,
      marginHorizontal: -28,
      paddingTop: 10,
      paddingBottom: 10,
      borderTopWidth: 0,
      backgroundColor: TRADE_SHEET_BG,
      overflow: 'hidden',
    },

    // Layer over the chart for loading, error and "no market data" messages: a mostly solid
    // background with the content centred.
    chartOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: isDark ? 'rgba(5,8,16,0.85)' : 'rgba(255,255,255,0.85)',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 50,
      paddingHorizontal: 24,
      paddingVertical: 16,
    },

    // Message title, and the smaller grey explanation under it.
    overlayText: {
      color: T.text,
      marginTop: 12,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      textAlign: 'center',
    },

    overlaySubText: {
      color: T.textMuted,
      marginTop: 8,
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
      textAlign: 'center',
      maxWidth: 320,
    },

    // Row of buttons under the message (for example "Retry"), each a bordered box with blue text.
    overlayActions: {
      marginTop: 20,
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 10,
      maxWidth: '100%',
    },

    // One bordered action button.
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

    // Small round floating button near the bottom right of the chart, and its text.
    floatingAutoBtn: {
      position: 'absolute',
      right: 56,
      bottom: 24,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(30, 41, 59, 0.7)' : 'rgba(255, 255, 255, 0.8)',
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)',
      zIndex: 100,
    },

    // Text inside the small round button.
    floatingAutoText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    // The area under the chart.
    /* â”€â”€ Bottom Area â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
    bottomArea: {
      backgroundColor: isDark ? T.bg : T.glass2,
      paddingHorizontal: 0,
      paddingTop: 0,
      paddingBottom: 0,
      overflow: 'visible',
      zIndex: 20,
      borderTopWidth: 0,
      borderTopColor: T.border,
    },

    // Row of time range buttons under the chart (left group and right group), with small grey
    // text.
    tvBottomToolbar: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingBottom: 8,
      gap: 10,
    },

    tvRangesLeft: { flexDirection: 'row', alignItems: 'center' },
    tvRangesRight: { flexDirection: 'row', alignItems: 'center', gap: 12, marginLeft: 'auto' },
    tvRangeButton: {
      flexDirection: 'row',
      alignItems: 'center',
      minWidth: 0,
      paddingRight: 2,
    },

    tvRangeText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, color: '#787B86' },
    tvRangeAutoText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, color: '#787B86' },

    // Buyer/seller sentiment: labels in sell red and buy blue.
    sentimentLabelsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginBottom: 0,
    },

    sentimentLabelSell: {
      color: RED,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },

    sentimentLabelBuy: {
      color: BLUE,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },

    // Thin two-colour bar: the red part is the share of sellers, the blue part the share of
    // buyers.
    sentimentBarRow: {
      flexDirection: 'row',
      height: 2,
      marginBottom: 4,
      borderRadius: 3,
      overflow: 'hidden',
      gap: 2,
    },

    // One part of the bar.
    sentimentHalf: {
      height: '100%',
      borderRadius: 3,
    },

    // Sellers' part in red.
    sentimentSell: {
      backgroundColor: RED,
    },

    // Buyers' part in blue.
    sentimentBuy: {
      backgroundColor: BLUE,
    },

    // Full-screen layer for the Sell / Lot / Buy dock.
    footerTradeDockLayer: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 140,
      elevation: 0,
    },

    // The dock at the bottom with the Sell button, lot size and Buy button, with a top line and a
    // soft shadow.
    footerTradeDock: {
      position: 'absolute',
      left: 0,
      right: 0,
      paddingTop: 10,

      // Stable keyboard clearance. The dock sits on the resized Android
      // viewport with only a tiny bottom safety gap, so the reliable space
      // belongs inside the dock. This keeps the Sell/Lot/Buy row away from
      // the keyboard edge without adding a large keyboard-height jump.
      paddingBottom: 20,
      backgroundColor: isDark ? T.bg : T.glass2,
      borderTopWidth: 1,
      borderTopColor: T.border,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: -4 },
      shadowOpacity: 0.08,
      shadowRadius: 10,
      elevation: 10,
    },

    // Full-screen layer for the lot size picker.
    footerLotPickerLayer: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 72,
      elevation: 0,
    },

    // The lot picker card with a shadow; the vertical version has rounded corners.
    footerLotPickerCard: {
      position: 'absolute',
      alignSelf: 'center',
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148, 163, 184, 0.24)' : '#D7DEE7',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 12 },
      shadowOpacity: isDark ? 0.28 : 0.14,
      shadowRadius: 16,
      elevation: 18,
      paddingVertical: 10,
      paddingHorizontal: 10,
    },

    // Vertical picker: rounded corners.
    footerLotPickerCardVertical: {
      borderRadius: 14,
      overflow: 'hidden',
    },

    // Body of the vertical picker: quick buttons on top, the list of values below.
    footerLotPickerVerticalBody: {
      flexDirection: 'column',
      alignItems: 'stretch',
      gap: 8,
      flexShrink: 1,
      minHeight: 0,
    },

    // Rows of quick lot buttons. Each button is light blue when chosen.
    footerLotPickerQuickRail: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 4,
    },

    // A wider row of quick buttons with space below it.
    footerLotPickerQuickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 14,
    },

    // One quick lot button.
    footerLotPickerQuickButton: {
      flex: 1,
      minHeight: 40,
      paddingHorizontal: 2,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 8,
    },

    // Chosen quick button: light blue.
    footerLotPickerQuickButtonActive: {
      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.14)' : '#E8F1FF',
    },

    // Quick button text: blue, bold when chosen.
    footerLotPickerQuickText: {
      color: '#3B82F6',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    footerLotPickerQuickTextActive: {
      color: '#2563EB',
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Scrolling list of lot values (sideways, or up and down in the vertical picker).
    footerLotPickerValuesScroll: {
      flex: 1,
      marginHorizontal: 0,
    },

    // The list in the vertical picker; it may shrink to fit.
    footerLotPickerValuesScrollVertical: {
      flexGrow: 0,
      flexShrink: 1,
      minHeight: 0,
      marginHorizontal: 0,
    },

    // Items of the sideways list.
    footerLotPickerValuesContent: {
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 0,
    },

    // Items of the vertical list, full width.
    footerLotPickerValuesContentVertical: {
      alignItems: 'stretch',
      gap: 4,
      paddingVertical: 0,
    },

    // One lot value button. In the vertical list each item has a fixed height so the list can
    // scroll to an exact item.
    footerLotPickerValueButton: {
      minHeight: 42,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
      paddingHorizontal: 6,
    },

    footerLotPickerValueButtonVertical: {
      height: FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT,
      width: '100%',
    },

    // Chosen value: light blue fill. Values inside the selected range: a lighter fill.
    footerLotPickerValueButtonActive: {
      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.18)' : '#E8F1FF',
    },

    footerLotPickerValueButtonRange: {
      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.1)' : '#F3F7FF',
    },

    // Value text; blue and bold when chosen or inside the range.
    footerLotPickerValueText: {
      color: isDark ? '#F8FAFC' : '#111827',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    footerLotPickerValueTextActive: {
      color: '#2563EB',
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    footerLotPickerValueTextRange: {
      color: '#2563EB',
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Older lot selector: a rounded bar with minus/plus buttons, a small label and the lot field.
    lotSelectorBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)',
      borderRadius: 10,
      padding: 4,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)',
    },

    // Minus/plus button of the older lot selector.
    lotStepperBtn: {
      width: 40,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
    },

    // Small "Lot" label.
    lotLabelText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? '#64748B' : TEXT_MUTED,
    },

    // The lot number field, centred.
    lotInput: {
      flex: 1,
      color: isDark ? '#E2E8F0' : '#0F172A',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
      textAlign: 'center',
      paddingVertical: 0,
    },

    // Round floating drawing button near the bottom left of the chart, with a shadow.
    floatingDrawBtn: {
      position: 'absolute',
      left: 12,
      bottom: 30,
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 6,
      elevation: 6,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
      zIndex: 40,
    },
    });
}
