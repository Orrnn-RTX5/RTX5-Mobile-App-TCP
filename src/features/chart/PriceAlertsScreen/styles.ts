// =============================================================================
// FILE: styles.ts
//
// Styles for the Price Alerts screen and its alert rows. They depend on the theme and dark mode,
// so a function builds them. Groups in order: screen and top bar, section titles, cards, form
// fields, the Above/Below buttons, form error, the "Set Alert" button, row separators, alert rows,
// the "Triggered" badge, and the empty-state box.
// =============================================================================

// StyleSheet builds the style objects; the theme type gives the color names.
import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

/**
 * Builds the styles for the given theme colors and dark mode.
 */
export function makePriceAlertsStyles(T: ThemeColors, isDark: boolean) {
  // Shared colors: screen, card, raised background, border, divider, section text and badge
  // background. Dark mode uses theme colors; light mode uses fixed light colors.
  const screenBg = T.bg;
  const cardBg = isDark ? T.glass2 : '#FFFFFF';
  const raisedBg = isDark ? T.glass1 : '#F8FAFC';
  const border = isDark ? T.border : '#E2E8F0';
  const divider = isDark ? T.borderSubtle : '#E2E8F0';
  const sectionText = isDark ? T.textMuted : '#94A3B8';
  const triggeredBadgeBg = isDark ? raisedBg : '#F1F5F9';

  return StyleSheet.create({
    // The whole screen, and a helper that fills the remaining space.
    screen: { flex: 1, backgroundColor: screenBg },
    flex1: { flex: 1 },

    // Top bar: a 48-point row with a thin line under it.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 48,
      paddingHorizontal: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: divider,
      backgroundColor: screenBg,
    },

    // Back button area and the centered title.
    headerBtn: { width: 40, height: 48, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.medium, textAlign: 'center', letterSpacing: 0.2 },

    // Small space at the top of the scrolling content.
    scrollContent: { paddingTop: 8 },

    // Section title row ("NEW ALERT", "MY ALERTS") with its icon, and the small bold title text.
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 8,
    },

    sectionTitle: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.8,
      color: sectionText,
    },

    // Rounded card with a border, used for the form and the alert list.
    card: {
      backgroundColor: cardBg,
      borderRadius: 14,
      marginHorizontal: 16,
      borderWidth: 1,
      borderColor: border,
      overflow: 'hidden',
    },

    // One form row: label on the left, field on the right.
    /* Form fields */
    fieldRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 13,
      paddingHorizontal: 16,
      minHeight: 52,
    },

    // Field label, and the field text aligned right with even-width digits.
    fieldLabel: { fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.medium, minWidth: 80 },
    fieldInput: {
      flex: 1,
      textAlign: 'right',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    // The Above / Below buttons and their text.
    conditionToggle: { flexDirection: 'row', gap: 8 },
    conditionPill: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: divider,
      backgroundColor: isDark ? raisedBg : 'transparent',
    },

    conditionPillText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium },

    // Form error row and its text.
    errorRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 16,
      paddingBottom: 10,
    },

    errorText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular },

    // The "Set Alert" button (also used for Retry) and its white text.
    createBtn: {
      margin: 12,
      borderRadius: 10,
      paddingVertical: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },

    createBtnText: { color: '#FFFFFF', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0.3 },

    // Thin line between rows, starting a little in from the left.
    separator: { height: StyleSheet.hairlineWidth, backgroundColor: divider, marginLeft: 16 },

    // One alert row: icon, details and trash button side by side.
    /* Alert list rows */
    alertRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 14,
      gap: 12,
    },

    // The rounded direction icon box.
    alertIcon: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },

    // Text part of a row: symbol line, condition, note, time and the trash button padding.
    alertBody: { flex: 1, gap: 2 },
    alertTopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    alertSymbol: { fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold, letterSpacing: 0.3 },
    alertCondition: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] },
    alertMessage: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular },
    alertTime: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'], marginTop: 2 },
    deleteBtn: { padding: 6 },

    // The small "Triggered" badge and its upper-case text.
    triggeredBadge: {
      backgroundColor: triggeredBadgeBg,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },

    triggeredBadgeText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? T.textDimmed : '#94A3B8',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },

    // Box shown when there are no alerts or an error, and its texts.
    /* Empty state */
    emptyCard: {
      marginHorizontal: 16,
      paddingVertical: 32,
      alignItems: 'center',
      gap: 8,
      borderRadius: 14,
      borderWidth: isDark ? 1 : 0,
      borderColor: border,
      backgroundColor: isDark ? cardBg : 'transparent',
    },

    emptyText: { fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.regular, marginTop: 4 },
    emptySubText: { fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular, textAlign: 'center', paddingHorizontal: 24 },
  });
}

/**
 * The type of the built styles, so the row component can accept them.
 */
export type PriceAlertsStyles = ReturnType<typeof makePriceAlertsStyles>;
