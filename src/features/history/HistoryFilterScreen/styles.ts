// =============================================================================
// FILE: styles.ts
//
// What this file does:
// The look (colors, sizes, spacing) of the History Filter screen: top bar, period list, calendar,
// selected-date boxes and the Apply button at the bottom.
//
// Colors come from the app theme (dark or light). The two normal themes are built once when the
// app loads and then reused, so opening the screen does not rebuild its styles.
//
// Used by: the History Filter screen.
// =============================================================================

import { StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Builds every style of the screen for one set of theme colors.
function createHistoryFilterStyles(T: ThemeColors) {
  return StyleSheet.create({
    // The whole screen and the page inside it use the theme background color.
    screen: { backgroundColor: T.bg },
    page: { flex: 1, backgroundColor: T.bg },

    // Top bar: back button, centered title and the side slot that balances it. Buttons are at
    // least 44 points tall and wide so they are easy to tap.
    header: {
      paddingBottom: 12,
      backgroundColor: T.bg,
    },

    headerRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center' },
    headerBackButton: {
      width: 44,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerSideSlot: { width: 44, minHeight: 44 },
    headerTitleWrap: { flex: 1, minWidth: 0, paddingHorizontal: 8 },

    // Screen title text, centered.
    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.title,
      lineHeight: 24,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
    },

    // The scrolling area, and a center column that is at most 600 points wide on tablets.
    scrollView: { flex: 1 },
    scrollContent: { flexGrow: 1, paddingTop: 16 },
    contentColumn: { width: '100%', maxWidth: 600, alignSelf: 'center' },

    // Short grey intro line under the title.
    intro: {
      color: T.textMuted,
      fontSize: FONT_SIZE.base,
      lineHeight: 21,
      textAlign: 'center',
      marginTop: 4,
      paddingHorizontal: 4,
      width: '100%',
      maxWidth: 600,
      alignSelf: 'center',
    },

    // Section titles such as "Time period" and "Custom range".
    sectionHeader: { marginBottom: 8 },
    sectionTitle: { color: T.text, fontSize: FONT_SIZE.xl, lineHeight: 22, fontWeight: FONT_WEIGHT.uiSemibold },

    // The rounded box that holds the list of periods.
    presetList: {
      borderRadius: 10,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: T.glass2,
    },

    // One period row: tap area, layout, thin divider line between rows and the tinted background
    // of the selected row.
    optionPressTarget: { minHeight: 52, overflow: 'hidden' },
    option: {
      minHeight: 52,
      paddingHorizontal: 12,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: T.glass2,
    },

    optionDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.border },
    optionSelected: { backgroundColor: T.accentGlow },

    // Row texts: the period name (accent color when selected), the small hint under "Custom", and
    // the circle icon on the right.
    optionCopy: { flex: 1, minWidth: 0 },
    optionText: { color: T.text, fontSize: FONT_SIZE.lg, lineHeight: 22, fontWeight: FONT_WEIGHT.medium },
    optionTextSelected: { color: T.accent, fontWeight: FONT_WEIGHT.medium },
    optionDetail: { marginTop: 2, color: T.textMuted, fontSize: FONT_SIZE.sm, lineHeight: 18 },
    optionStatus: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },

    // The calendar section under the list, separated by a thin line.
    calendarCard: {
      marginTop: 24,
      paddingTop: 20,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: T.border,
    },

    calendarHeading: { marginBottom: 14 },
    calendarSurface: {
      marginTop: 0,
      paddingHorizontal: 4,
      paddingTop: 4,
      paddingBottom: 12,
    },

    // Month bar: arrow buttons (faded when disabled) and the month title.
    monthNav: { minHeight: 44, marginBottom: 8, flexDirection: 'row', alignItems: 'center' },
    monthNavButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    monthNavButtonDisabled: { opacity: 0.32 },
    monthLabel: { flex: 1, minWidth: 0, color: T.text, fontSize: FONT_SIZE.xl, lineHeight: 22, fontWeight: FONT_WEIGHT.medium, textAlign: 'center' },

    // Weekday names row and the rows of day cells (7 equal columns).
    dayHeaderRow: { flexDirection: 'row', marginBottom: 6 },
    dayHeaderText: { flex: 1, color: T.textMuted, fontSize: FONT_SIZE.sm, lineHeight: 18, fontWeight: FONT_WEIGHT.regular, textAlign: 'center' },
    calRow: { flexDirection: 'row' },
    calCell: { minHeight: 44, flex: 1, alignItems: 'center', justifyContent: 'center' },

    // The tinted band behind days inside the chosen range, with rounded ends at the first and last
    // day.
    calCellInRange: { backgroundColor: T.accentGlow },
    calCellRangeStart: { backgroundColor: T.accentGlow, borderTopLeftRadius: 22, borderBottomLeftRadius: 22 },
    calCellRangeEnd: { backgroundColor: T.accentGlow, borderTopRightRadius: 22, borderBottomRightRadius: 22 },

    // The round marker behind a day number: filled for a chosen day, outlined for today.
    calDayCircle: { width: 36, minHeight: 36, maxWidth: '100%', borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
    calDaySelected: { backgroundColor: T.accent },
    calDayToday: { borderWidth: 1, borderColor: T.accent },

    // Day number text in its different states: normal, chosen (white), today, inside the range,
    // and future (faded). "tabular-nums" gives all digits the same width so columns line up.
    calDayText: { color: T.text, fontSize: FONT_SIZE.base, lineHeight: 20, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },
    calDayTextSelected: { color: '#FFFFFF', fontWeight: FONT_WEIGHT.uiSemibold },
    calDayTextToday: { color: T.accent, fontWeight: FONT_WEIGHT.uiSemibold },
    calDayTextInRange: { color: T.accent, fontWeight: FONT_WEIGHT.uiSemibold },
    calDayTextDisabled: { color: T.textDimmed, opacity: 0.5 },

    // The "Start date" / "End date" boxes: side by side, or under each other on small screens.
    selectionInfo: { marginTop: 16 },
    selectionFields: { flexDirection: 'row', gap: 10 },
    selectionFieldsStacked: { flexDirection: 'column' },
    selectionField: {
      flexGrow: 1,
      flexBasis: 0,
      minWidth: 0,
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 8,
      backgroundColor: T.glass2,
      borderWidth: 1,
      borderColor: T.border,
    },

    selectionFieldStacked: {
      flexGrow: 0,
      flexBasis: 'auto',
      width: '100%',
    },

    selectionFieldLabel: { color: T.textMuted, fontSize: FONT_SIZE.sm, lineHeight: 18 },
    selectionFieldValue: { marginTop: 4, color: T.text, fontSize: FONT_SIZE.base, lineHeight: 21, fontWeight: FONT_WEIGHT.regular, fontVariant: ['tabular-nums'] },

    // The bottom bar and the "Apply Custom Range" button (faded while disabled).
    footer: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: T.border, backgroundColor: T.bg },
    applyBtn: {
      minHeight: 52,
      width: '100%',
      maxWidth: 600,
      alignSelf: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: T.accent,
    },

    applyBtnDisabled: { opacity: 0.4 },
    applyBtnText: { color: '#FFFFFF', fontSize: FONT_SIZE.lg, lineHeight: 22, fontWeight: FONT_WEIGHT.uiSemibold, textAlign: 'center' },
  });
}

// Ready-made styles for the dark and light themes, built once.
const DARK_HISTORY_FILTER_STYLES = createHistoryFilterStyles(GDark);
const LIGHT_HISTORY_FILTER_STYLES = createHistoryFilterStyles(GLight);

/**
 * Returns the styles for the given theme colors. The normal dark and light themes get the
 * ready-made copies; any other color set gets freshly built styles.
 */
export function makeHistoryFilterStyles(T: ThemeColors) {
  if (T === GDark) return DARK_HISTORY_FILTER_STYLES;
  if (T === GLight) return LIGHT_HISTORY_FILTER_STYLES;
  return createHistoryFilterStyles(T);
}
