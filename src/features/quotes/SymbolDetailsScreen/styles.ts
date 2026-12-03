// =============================================================================
// FILE: styles.ts
//
// What this file does:
// All the styles (sizes, colors, spacing) of the Quote Details screen and its small parts. One
// function builds them for the current theme (dark or light) and returns them in named groups:
// - fl: flag / asset icon next to a symbol.
// - sec: collapsible section card.
// - rw: label/value table row.
// - mp: small metric pill (Mid, Open, Prev, Vol).
// - rangeB: day range bar with its knob.
// - mom: buyers/sellers (market sentiment) bar.
// - ses: trading session dots.
// - nav: top bar pieces and the small "live" dot.
// - glassHero: the big main card.
// - hero: symbol name and change texts.
// - ticker: the SELL / BUY panel.
// - act: the Trade Now and Full Chart buttons.
//
// Used by: SymbolDetailsScreen.tsx and SubComponents.tsx.
// =============================================================================

// React Native's style helper, the shared spacing sizes, and the theme color type.
import { StyleSheet } from 'react-native';
import { spacing, FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, LINE_HEIGHT, TABULAR_NUMS } from '../../../ui/theme/index';
import type { ThemeColors } from '../../../ui/theme/glass';

/**
 * Builds all style groups for a theme. T = the theme colors, isDark = dark mode on.
 */
export function makeSymbolDetailsStyles(T: ThemeColors, isDark: boolean) {
  // Shared colors: card background, inner surfaces, and their borders (soft grey-blue lines in
  // dark mode).
  // Dark theme matches the app palette: #121212 canvas + #1E1E1E cards.
  const cardBg = isDark ? '#1E1E1E' : T.glass2;
  const nestedSurface = isDark ? '#1E1E1E' : T.glass1;
  const cardBorder = isDark ? 'rgba(148,163,184,0.18)' : T.border;
  const nestedBorder = isDark ? 'rgba(148,163,184,0.14)' : T.border;

  return {
    // Flags: two round flag images side by side, the second one overlapping the first, or one
    // rounded icon box for metals, crypto and indices.
    fl: StyleSheet.create({
      wrap: { flexDirection: 'row', alignItems: 'center', marginRight: 14 },
      ring: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: isDark ? 'rgba(59,130,246,0.2)' : T.border, overflow: 'hidden', backgroundColor: isDark ? '#1E1E1E' : T.glass2, shadowColor: isDark ? '#000' : '#475569', shadowOffset: { width: 0, height: 4 }, shadowOpacity: isDark ? 0 : 0.05, shadowRadius: 12, elevation: 0 },
      overlap: { marginLeft: -12 },
      img: { width: 40, height: 40, borderRadius: 20 },
      iconWrap: { width: 44, height: 44, borderRadius: 14, backgroundColor: isDark ? 'rgba(59,130,246,0.08)' : T.glass1, borderWidth: 1, borderColor: isDark ? 'rgba(59,130,246,0.15)' : 'rgba(0,0,0,0.04)', alignItems: 'center', justifyContent: 'center', marginRight: 14 },
    }),

    // Section card: rounded card with a shadow, a header row with a small icon box and an
    // upper-case grey title.
    sec: StyleSheet.create({
      card: { backgroundColor: cardBg, borderWidth: 1, borderColor: cardBorder, borderRadius: 16, marginHorizontal: spacing.md, marginBottom: 12, overflow: 'hidden', shadowColor: isDark ? '#000' : '#64748B', shadowOffset: { width: 0, height: 8 }, shadowOpacity: isDark ? 0.36 : 0.08, shadowRadius: 24, elevation: 4 },
      headerGrad: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: T.border, gap: 10 },
      iconBox: { width: 26, height: 26, borderRadius: 7, backgroundColor: isDark ? 'rgba(96,165,250,0.1)' : 'rgba(37,99,235,0.08)', alignItems: 'center', justifyContent: 'center' },
      title: { color: T.textSub, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4, textTransform: 'uppercase' },
    }),

    // Table row: label on the left, right-aligned value (equal-width digits) with a line below.
    rw: StyleSheet.create({
      row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: T.border },
      key: { color: T.textSub, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.2 },
      val: { color: T.text, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'], maxWidth: '65%', textAlign: 'right', letterSpacing: 0 },
    }),

    // Metric pill: a small rounded box with an icon and label on top and the value below.
    mp: StyleSheet.create({
      chip: { flex: 1, backgroundColor: isDark ? nestedSurface : T.glass2, shadowColor: isDark ? '#000' : '#475569', shadowOffset: { width: 0, height: 2 }, shadowOpacity: isDark ? 0 : 0.03, shadowRadius: 8, elevation: 0, borderWidth: 1, borderColor: nestedBorder, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 4, alignItems: 'center' },
      iconRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 },
      lbl: { color: T.textMuted, fontSize: FONT_SIZE.xs, textTransform: 'uppercase', letterSpacing: 0.4, fontWeight: FONT_WEIGHT.regular },
      val: { color: T.text, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'], letterSpacing: 0 },
    }),

    // Range bar: a thin track, a colored fill from the left, and a round knob at the price
    // position.
    rangeB: StyleSheet.create({
      track: { height: 3, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)', borderRadius: 2, position: 'relative' },
      fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 2 },
      knob: { position: 'absolute', top: -6, width: 14, height: 14, borderRadius: 7, borderWidth: 2, marginLeft: -7, backgroundColor: cardBg },
    }),

    // Sentiment bar: title, percent texts on both sides, a two-color bar in the middle, and BUYERS
    // / SELLERS labels below.
    mom: StyleSheet.create({
      container: { marginHorizontal: 16, marginBottom: 16, padding: 14 },
      header: { marginBottom: 12 },
      title: { color: T.textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 },
      barRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },

      // Percent texts have a fixed width so the bar does not move when the numbers change.
      pctText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'], width: 38 },

      // The bar track holds the green and the red part next to each other.
      barTrack: { flex: 1, height: 6, borderRadius: 3, flexDirection: 'row', overflow: 'hidden', backgroundColor: T.border },
      barFillLeft: { height: 6 },
      barFillRight: { height: 6 },
      labelRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, paddingHorizontal: 48 },
      label: { fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 },
    }),

    // Session dots: a grey dot, and a glowing green one for the active session.
    ses: StyleSheet.create({
      dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: T.borderMedium },
      dotActive: { backgroundColor: T.up, shadowColor: T.up, shadowOpacity: 0.6, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } },
    }),

    // Top bar pieces: the bar row, square back and icon buttons, the center group, the green
    // "live" dot, and the category text.
    nav: StyleSheet.create({
      bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingTop: 44, paddingBottom: 8 },
      back: { width: 38, height: 38, borderRadius: 12, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : T.glass1, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.06)' : T.border },
      center: { flexDirection: 'row', alignItems: 'center', gap: 6 },
      liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: T.up, shadowColor: T.up, shadowOpacity: 0.8, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } },
      categoryText: { color: T.textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, letterSpacing: 0.8, textTransform: 'uppercase' },
      rightGroup: { flexDirection: 'row', gap: 6 },
      iconBtn: { width: 38, height: 38, borderRadius: 12, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : T.glass1, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.06)' : T.border },
    }),

    // The big main card: rounded with a shadow, a light top edge (dark mode), the header row, the
    // big price row, the metric pills row and the day range card.
    glassHero: StyleSheet.create({
      container: { marginHorizontal: spacing.md, marginBottom: 16, borderRadius: 24, overflow: 'hidden', borderColor: cardBorder, borderWidth: 1, backgroundColor: cardBg, shadowColor: isDark ? '#000' : '#64748B', shadowOffset: { width: 0, height: 10 }, shadowOpacity: isDark ? 0.38 : 0.08, shadowRadius: 28, elevation: 4 },
      borderHighlight: { position: 'absolute', top: 0, left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.15)' },
      header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 8, paddingBottom: 0 },
      priceRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingBottom: 8, gap: 10 },

      // The big price, with a soft text shadow in dark mode.
      bigPrice: { fontSize: FONT_SIZE.displayLg, fontWeight: FONT_WEIGHT.bold, fontVariant: ['tabular-nums'], letterSpacing: 0, textShadowColor: isDark ? 'rgba(0,0,0,0.4)' : 'transparent', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 6 },
      ptsTxt: { color: T.textSub, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'], marginTop: 4 },
      metricsRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, marginBottom: 6 },

      // Day range card and its low / range / high texts.
      rangeCard: { marginHorizontal: 14, marginBottom: 8, backgroundColor: nestedSurface, borderRadius: 12, borderWidth: 1, borderColor: nestedBorder, paddingVertical: 10 },
      rangeTop: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingBottom: 8 },
      rangeLbl: { color: T.textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, letterSpacing: 0.4, marginBottom: 4 },
      rangeVal: { color: T.text, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] },
    }),

    // Symbol text, full name, a status badge, and the change pill with its text.
    hero: StyleSheet.create({
      sym: { color: T.text, fontSize: FONT_SIZE.hero, fontWeight: FONT_WEIGHT.bold, letterSpacing: 0 },
      name: { color: T.textSub, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.regular, marginTop: 2 },
      statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', marginBottom: 12 },
      statusDot: { width: 6, height: 6, borderRadius: 3 },
      statusTxt: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 },
      changePill: { flexDirection: 'row', alignItems: 'center', gap: 3 },
      changeTxt: { fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
    }),

    // SELL / BUY panel: the box, the spread badge that hangs from the top edge, the row of the two
    // sides (always left to right), each side's label, arrow and price (the last digits bigger),
    // the middle divider with the pip badge, and the status strip at the bottom.
    ticker: StyleSheet.create({
      container: { marginHorizontal: 14, marginBottom: 8, borderRadius: 16, borderWidth: 1, borderColor: nestedBorder, backgroundColor: nestedSurface, position: 'relative', overflow: 'hidden' },

      // The spread badge hangs centered from the top edge, rounded only at the bottom.
      spreadBadge: { position: 'absolute', top: -1, alignSelf: 'center', zIndex: 10, backgroundColor: isDark ? 'rgba(15,20,35,0.95)' : T.glass2, borderBottomLeftRadius: 10, borderBottomRightRadius: 10, paddingHorizontal: 14, paddingVertical: 5, borderWidth: 1, borderTopWidth: 0, borderColor: T.border, flexDirection: 'row', alignItems: 'center', gap: 6 },
      spreadVal: { color: T.text, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
      spreadLbl: { color: T.textSub, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 },

      // Row of SELL, divider and BUY. Always left to right, also in right-to-left languages, so
      // SELL stays on the left.
      inner: { flexDirection: 'row', direction: 'ltr', alignItems: 'stretch' },

      // One button side, its label row, label text and small round arrow.
      side: { flex: 1, alignItems: 'center', position: 'relative', paddingTop: 26, paddingBottom: 12 },
      sideHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
      sideLabel: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 },
      arrowWrap: { width: 16, height: 16, borderRadius: 8, backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : T.border, alignItems: 'center', justifyContent: 'center' },

      // Price line: the main part, and the last two digits a little bigger and colored.
      priceWrap: { flexDirection: 'row', alignItems: 'baseline' },
      priceBase: { color: T.text, fontSize: FONT_SIZE.heading, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'], letterSpacing: 0 },
      pipHighlight: { fontSize: FONT_SIZE.hero, fontWeight: FONT_WEIGHT.bold, fontVariant: ['tabular-nums'], letterSpacing: 0 },
      accentBar: { width: '80%', height: 3, borderRadius: 1.5, marginTop: 4, opacity: 0.9 },

      // Middle column: a thin vertical line and the white pip badge on top of it.
      dividerCol: { alignItems: 'center', justifyContent: 'center', width: 44, position: 'relative' },
      dividerLine: { width: 1, backgroundColor: T.border, position: 'absolute', top: 0, bottom: 0 },
      pipBadge: { backgroundColor: isDark ? 'rgba(255,255,255,0.75)' : '#FFFFFF', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, zIndex: 2, alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 1.5 }, shadowOpacity: 0.1, shadowRadius: 3, elevation: 2, marginTop: 14 },
      pipVal: { color: isDark ? '#000' : T.text, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
      pipUnit: { color: isDark ? '#000' : '#64748B', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 },

      // Status strip at the bottom of the panel, with the dot and text.
      infoStrip: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8 },
      infoItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
      infoTxt: { color: T.textSub, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },
    }),

    // Action buttons: a row of two equal buttons. Trade Now is blue with a glow; Full Chart is a
    // card-colored button with a border.
    act: StyleSheet.create({
      row: { flexDirection: 'row', gap: 8, marginHorizontal: spacing.md, marginBottom: 16 },
      btn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderRadius: 14, paddingVertical: 15, gap: 6, overflow: 'hidden' },
      buyBtn: { borderWidth: 0, shadowColor: '#2563EB', shadowOpacity: 0.4, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
      buyTxt: { color: '#fff', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold },
      chartBtn: { backgroundColor: isDark ? cardBg : T.glass2, borderWidth: 1, borderColor: cardBorder, shadowColor: isDark ? '#000' : '#64748B', shadowOffset: { width: 0, height: 4 }, shadowOpacity: isDark ? 0.22 : 0.05, shadowRadius: 12, elevation: 1 },
      chartTxt: { color: T.textSub, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold },
    }),

    // Strictly iOS-only institutional Quote Details (Properties) above-part design system.
    // Built on the exact same monochrome card surface (#1E1E1E / #FFFFFF), radius (16), and
    // hairline grammar as SymbolSpecificationSurface directly below so the entire screen reads
    // as one cohesive Apple Stocks / Bloomberg-grade terminal. Android never applies these.
    ios: StyleSheet.create({
      // Clean borderless Apple HIG navigation bar: glass back orb on left, centered title,
      // minimal pure-icon Price Alerts & Share actions on right.
      navBar: {
        height: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
      },
      navLeftSlot: {
        width: 76,
        alignItems: 'flex-start',
        justifyContent: 'center',
      },
      navBackOrb: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
      },
      navTitle: {
        flex: 1,
        textAlign: 'center',
        fontSize: FONT_SIZE.titleSm,
        lineHeight: LINE_HEIGHT.titleSm,
        fontWeight: FONT_WEIGHT.semibold,
        letterSpacing: LETTER_SPACING.heading,
        color: T.text,
      },
      navRightSlot: {
        width: 76,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 6,
      },
      navIconBtn: {
        width: 34,
        height: 34,
        alignItems: 'center',
        justifyContent: 'center',
      },

      // Editorial Apple Stocks / Bloomberg instrument masthead directly on the canvas (zero boxes, zero clutter).
      masthead: {
        paddingHorizontal: 16,
        paddingTop: 6,
        paddingBottom: 14,
      },
      mastheadTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
      },
      mastheadSymbol: {
        flexShrink: 1,
        color: T.text,
        fontSize: FONT_SIZE.hero,
        lineHeight: 27,
        fontWeight: FONT_WEIGHT.bold,
        letterSpacing: -0.5,
      },
      mastheadStatus: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
      },
      mastheadStatusHalo: {
        width: 12,
        height: 12,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
      },
      mastheadStatusDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
      },
      mastheadStatusText: {
        fontSize: FONT_SIZE.sm,
        lineHeight: LINE_HEIGHT.sm,
        fontWeight: FONT_WEIGHT.medium,
        letterSpacing: 0.1,
      },
      mastheadName: {
        color: T.textSub,
        fontSize: FONT_SIZE.md,
        lineHeight: LINE_HEIGHT.md,
        fontWeight: FONT_WEIGHT.regular,
        letterSpacing: LETTER_SPACING.subtle,
        marginTop: 2,
      },
      mastheadCategoryMuted: {
        color: T.textMuted,
      },
      mastheadSpotPrice: {
        color: T.text,
        fontSize: FONT_SIZE.displayLg,
        lineHeight: 42,
        fontWeight: FONT_WEIGHT.bold,
        letterSpacing: -1.0,
        fontVariant: TABULAR_NUMS,
        marginTop: 12,
      },
      mastheadDeltaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        marginTop: 4,
      },
      mastheadChangeGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 1,
      },
      mastheadChangeText: {
        fontSize: FONT_SIZE.md,
        lineHeight: 18,
        fontWeight: FONT_WEIGHT.semibold,
        letterSpacing: LETTER_SPACING.title,
        fontVariant: TABULAR_NUMS,
      },
      mastheadTodayText: {
        color: T.textMuted,
        fontSize: FONT_SIZE.sm,
        lineHeight: LINE_HEIGHT.sm,
        fontWeight: FONT_WEIGHT.regular,
        marginLeft: 2,
      },
      execModeLabel: {
        fontSize: FONT_SIZE.xs,
        lineHeight: LINE_HEIGHT.xs,
        fontWeight: FONT_WEIGHT.medium,
        letterSpacing: 0.2,
        flexShrink: 0,
      },
      mastheadDivider: {
        height: StyleSheet.hairlineWidth,
        marginHorizontal: 16,
        marginBottom: 14,
        backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
      },

      // Standalone pro-trader SELL / BUY execution deck directly on canvas (zero nested card-in-card borders).
      execDeck: {
        position: 'relative',
        marginHorizontal: 14,
        marginBottom: 10,
      },
      quoteRow: {
        flexDirection: 'row',
        direction: 'ltr',
        alignItems: 'stretch',
        gap: 10,
      },
      quoteSide: {
        flex: 1,
        borderRadius: 14,
        borderWidth: 1,
        paddingTop: 10,
        paddingBottom: 13,
        paddingHorizontal: 14,
      },
      quoteSideSell: {
        backgroundColor: isDark ? '#1B1315' : '#FEF2F2',
        borderColor: isDark ? 'rgba(239,68,68,0.28)' : 'rgba(220,38,38,0.22)',
      },
      quoteSideBuy: {
        backgroundColor: isDark ? '#121925' : '#EFF6FF',
        borderColor: isDark ? 'rgba(59,130,246,0.30)' : 'rgba(37,99,235,0.22)',
      },
      quoteSideSellPressed: {
        backgroundColor: isDark ? '#27171B' : '#FEE2E2',
      },
      quoteSideBuyPressed: {
        backgroundColor: isDark ? '#182438' : '#DBEAFE',
      },
      quoteSideHeaderLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-start',
        marginBottom: 8,
      },
      quoteSideHeaderRight: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        marginBottom: 8,
      },
      quoteSideLabel: {
        fontSize: FONT_SIZE.xs,
        lineHeight: LINE_HEIGHT.xs,
        fontWeight: FONT_WEIGHT.bold,
        letterSpacing: 0.7,
      },
      quotePriceLine: {
        flexDirection: 'row',
        alignItems: 'baseline',
        justifyContent: 'center',
      },
      quotePriceLead: {
        color: isDark ? 'rgba(255,255,255,0.68)' : '#475569',
        fontSize: FONT_SIZE.lg,
        lineHeight: 28,
        fontWeight: FONT_WEIGHT.medium,
        fontVariant: TABULAR_NUMS,
        letterSpacing: -0.2,
      },
      quotePriceBig: {
        color: isDark ? '#FFFFFF' : '#0F172A',
        fontSize: FONT_SIZE.displaySm,
        lineHeight: 28,
        fontWeight: FONT_WEIGHT.bold,
        fontVariant: TABULAR_NUMS,
        letterSpacing: -0.5,
      },
      quotePriceRaised: {
        color: isDark ? '#FFFFFF' : '#0F172A',
        fontSize: FONT_SIZE.base,
        lineHeight: 17,
        fontWeight: FONT_WEIGHT.semibold,
        fontVariant: TABULAR_NUMS,
        marginLeft: 1,
        transform: [{ translateY: -8 }],
      },
      // Floating Spread bridge pill aligned cleanly with the SELL / BUY header row so prices stay 100% unobstructed.
      spreadBridgeWrap: {
        position: 'absolute',
        top: 6,
        left: 0,
        right: 0,
        alignItems: 'center',
        zIndex: 2,
      },
      spreadBridgePill: {
        backgroundColor: isDark ? '#121212' : T.bg,
        borderWidth: 1,
        borderColor: isDark ? 'rgba(255,255,255,0.16)' : '#CBD5E1',
        borderRadius: 8,
        paddingHorizontal: 8,
        paddingVertical: 3,
      },
      spreadBridgeText: {
        color: isDark ? 'rgba(255,255,255,0.84)' : '#334155',
        fontSize: FONT_SIZE.xs,
        lineHeight: 13,
        fontWeight: FONT_WEIGHT.semibold,
        fontVariant: TABULAR_NUMS,
        letterSpacing: 0.2,
      },

      // Unified monochrome institutional card (used for Instrument Data rows below).
      card: {
        marginHorizontal: 14,
        marginBottom: 10,
        borderRadius: 16,
        overflow: 'hidden',
        backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
        borderWidth: 1,
        borderColor: isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0',
      },

      // Monochrome institutional action bar (crisp high-contrast primary CTA so zero color clashes under SELL/BUY).
      actionsRow: {
        flexDirection: 'row',
        gap: 10,
        marginHorizontal: 14,
        marginBottom: 14,
      },
      actionBtn: {
        flex: 1,
        height: 44,
        borderRadius: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
      },
      actionPrimary: {
        backgroundColor: isDark ? '#FFFFFF' : '#0F172A',
      },
      actionPrimaryText: {
        color: isDark ? '#0F172A' : '#FFFFFF',
        fontSize: FONT_SIZE.lg,
        lineHeight: 20,
        fontWeight: FONT_WEIGHT.semibold,
        letterSpacing: LETTER_SPACING.title,
      },
      actionSecondary: {
        backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
        borderWidth: 1,
        borderColor: isDark ? 'rgba(148,163,184,0.18)' : '#E3E8F0',
      },
      actionSecondaryText: {
        color: T.text,
        fontSize: FONT_SIZE.lg,
        lineHeight: 20,
        fontWeight: FONT_WEIGHT.semibold,
        letterSpacing: LETTER_SPACING.title,
      },

      // Clean drill-down navigation rows linking to Market Statistics, Properties, and Price Alerts with live data previews.
      linkSectionLabel: {
        color: T.textMuted,
        fontSize: FONT_SIZE.xs,
        lineHeight: LINE_HEIGHT.xs,
        fontWeight: FONT_WEIGHT.semibold,
        letterSpacing: 0.5,
        textTransform: 'uppercase',
        marginHorizontal: 18,
        marginTop: 2,
        marginBottom: 6,
      },
      linkRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 11,
        gap: 12,
      },
      linkRowPressed: {
        backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.03)',
      },
      linkRowDivider: {
        height: StyleSheet.hairlineWidth,
        marginLeft: 56,
        backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7',
      },
      linkIconBox: {
        width: 30,
        height: 30,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
        flexShrink: 0,
      },
      linkCopy: {
        flex: 1,
        minWidth: 0,
      },
      linkTitle: {
        color: T.text,
        fontSize: FONT_SIZE.lg,
        lineHeight: 20,
        fontWeight: FONT_WEIGHT.semibold,
        letterSpacing: LETTER_SPACING.title,
      },
      linkSubtitle: {
        color: T.textMuted,
        fontSize: FONT_SIZE.sm,
        lineHeight: LINE_HEIGHT.sm,
        fontWeight: FONT_WEIGHT.regular,
        fontVariant: TABULAR_NUMS,
        marginTop: 2,
      },
    }),
  };
}

/**
 * The type of the style groups, so other files can use it.
 */
export type SymbolDetailsStyles = ReturnType<typeof makeSymbolDetailsStyles>;
