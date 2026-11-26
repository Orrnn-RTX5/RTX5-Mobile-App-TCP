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
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/index';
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
    })
  };
}

/**
 * The type of the style groups, so other files can use it.
 */
export type SymbolDetailsStyles = ReturnType<typeof makeSymbolDetailsStyles>;
