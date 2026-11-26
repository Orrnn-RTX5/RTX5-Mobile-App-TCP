// =============================================================================
// FILE: src/features/settings/JournalScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines the shared React Native StyleSheet for `JournalScreen`,
// `JournalRouteFallback`, and journal card/timeline/note/calendar layouts in
// both Light and Dark themes.
//
// HOW IT WORKS:
// Pre-builds and caches two static StyleSheets (`DARK_JOURNAL_STYLES` and
// `LIGHT_JOURNAL_STYLES`) for the standard app themes so `makeJournalStyles(T)`
// returns instantaneously without re-allocating style objects on every render.
// =============================================================================

import { StyleSheet } from 'react-native';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Builds the Journal screen stylesheet from the active theme's surface, text, and profit/loss colors.
function createJournalStyles(T: ThemeColors) {
  const bg = T.bgRoot;
  const surface = T.bgSecondary;
  const surfaceHi = T.glass1;
  const border = T.border;
  const borderSoft = T.borderSubtle;
  const text = T.text;
  const textSub = T.textSub;
  const textMuted = T.textMuted;
  const action = T.trading.buy.primary;
  const buy = T.trading.profit;
  const sell = T.trading.loss;
  const note = T.accent;
  const neutral = T.flat;
  const isDark = T.bgRoot === '#121212';
  const subtleFill = isDark ? 'rgba(148, 163, 184, 0.08)' : T.glass1;

  return StyleSheet.create({
    // --- Screen Shell, Top Header Bar & Status Pill ---
    screen: {
      flex: 1,
      backgroundColor: bg,
    },

    header: {
      minHeight: 68,
      paddingHorizontal: 12,
      paddingBottom: 8,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: bg,
      borderBottomWidth: 1,
      borderBottomColor: borderSoft,
    },

    backButton: {
      width: 36,
      height: 36,
      alignItems: 'flex-start',
      justifyContent: 'center',
      paddingLeft: 4,
    },

    headerTitleWrap: {
      flex: 1,
      marginLeft: 10,
    },

    headerTitle: {
      color: text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    headerSub: {
      color: textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
    },

    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    headerActionButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: subtleFill,
      borderWidth: 1,
      borderColor: borderSoft,
    },

    headerActionButtonDisabled: {
      opacity: 0.55,
    },

    statusPill: {
      minHeight: 28,
      paddingHorizontal: 10,
      borderRadius: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      backgroundColor: 'rgba(37, 99, 235, 0.13)',
      borderWidth: 1,
      borderColor: 'rgba(37, 99, 235, 0.28)',
    },

    statusDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },

    statusDotLive: {
      backgroundColor: buy,
    },

    statusDotMuted: {
      backgroundColor: textMuted,
    },

    statusPillText: {
      color: action,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    // --- Session Summary Card & KPI Metric Strip ---
    container: {
      flex: 1,
    },

    content: {
      paddingHorizontal: 10,
      paddingTop: 10,
    },

    summaryWrap: {
      paddingHorizontal: 10,
      paddingVertical: 10,
    },

    summaryCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: surface,
      paddingHorizontal: 10,
      paddingVertical: 10,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: isDark ? 0.2 : 0.08,
      shadowRadius: 12,
      elevation: 3,
    },

    summaryHeader: {
      minHeight: 30,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      marginBottom: 10,
    },

    summaryTitle: {
      color: text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    summarySub: {
      color: textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },

    summaryStatus: {
      minHeight: 28,
      paddingHorizontal: 9,
      borderRadius: 8,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: isDark ? 'rgba(37, 99, 235, 0.12)' : 'rgba(37, 99, 235, 0.08)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(37, 99, 235, 0.24)' : 'rgba(37, 99, 235, 0.14)',
    },

    summaryStatusText: {
      color: action,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    summaryMetrics: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(2, 6, 23, 0.28)' : T.glass1,
      borderWidth: 1,
      borderColor: borderSoft,
      paddingVertical: 6,
    },

    summaryItem: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 4,
    },

    summaryLabel: {
      color: textMuted,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
      textAlign: 'center',
    },

    summaryValue: {
      color: text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      marginTop: 5,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
      textAlign: 'center',
    },

    summaryDivider: {
      width: 1,
      height: 34,
      backgroundColor: border,
    },

    // --- Activity Toolbar & Category Filter Chips ---
    activityToolbar: {
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      marginTop: 12,
      marginBottom: 2,
    },

    activityToolbarTitle: {
      color: text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    activityToolbarSub: {
      color: textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
    },

    toolbarNoteButton: {
      minHeight: 32,
      paddingHorizontal: 10,
      borderRadius: 9,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: isDark ? 'rgba(37, 99, 235, 0.12)' : 'rgba(37, 99, 235, 0.08)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(37, 99, 235, 0.25)' : 'rgba(37, 99, 235, 0.16)',
    },

    toolbarNoteText: {
      color: action,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    filterRow: {
      gap: 6,
      paddingVertical: 10,
      paddingRight: 6,
    },

    filterChip: {
      minHeight: 30,
      paddingHorizontal: 11,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 6,
      backgroundColor: subtleFill,
      borderWidth: 1,
      borderColor: borderSoft,
    },

    filterChipActive: {
      backgroundColor: 'rgba(37, 99, 235, 0.16)',
      borderColor: 'rgba(37, 99, 235, 0.4)',
    },

    filterText: {
      color: textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    filterTextActive: {
      color: action,
    },

    filterCount: {
      color: textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    // --- Date Groups & Compact Terminal Log Rows ---
    dateGroup: {
      marginTop: 0,
      marginBottom: 10,
    },

    dateHeading: {
      color: textSub,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      marginBottom: 7,
      paddingLeft: 2,
    },

    terminalLogRow: {
      minHeight: 34,
      justifyContent: 'center',
      marginBottom: 4,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: borderSoft,
      backgroundColor: isDark ? 'rgba(15, 23, 42, 0.46)' : '#FFFFFF',
      paddingHorizontal: 8,
      paddingVertical: 7,
    },

    terminalLogRowError: {
      borderColor: isDark ? 'rgba(239, 68, 68, 0.32)' : 'rgba(220, 38, 38, 0.22)',
      backgroundColor: isDark ? 'rgba(127, 29, 29, 0.16)' : 'rgba(254, 242, 242, 0.95)',
    },

    terminalLogText: {
      color: textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    terminalLogTime: {
      color: textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    terminalLogSource: {
      color: text,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    terminalLogSourceTrades: {
      color: action,
    },

    terminalLogSourceAccounts: {
      color: T.trading.profit,
    },

    terminalLogSourceActions: {
      color: '#F59E0B',
    },

    terminalLogSourceNotes: {
      color: note,
    },

    terminalLogSourceError: {
      color: sell,
    },

    terminalLogMessage: {
      color: textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 17,
    },

    // --- Activity Timeline Cards & Two-Column Metric Grid ---
    timeline: {
      gap: 0,
    },

    timelineRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
    },

    activityCard: {
      flex: 1,
      marginBottom: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: border,
      borderLeftWidth: 3,
      backgroundColor: surface,
      padding: 10,
    },

    activityTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginBottom: 8,
    },

    activityTitleBlock: {
      flex: 1,
      minWidth: 0,
    },

    activityMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 6,
    },

    activityTime: {
      color: textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: ['tabular-nums'],
    },

    actionPill: {
      minHeight: 24,
      paddingHorizontal: 8,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },

    actionPillText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0.2,
    },

    activityTitle: {
      flex: 1,
      color: text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    symbolBadge: {
      color: text,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 7,
      backgroundColor: surfaceHi,
      overflow: 'hidden',
    },

    detailGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginHorizontal: -4,
      rowGap: 6,
    },

    detailItem: {
      width: '50%',
      paddingHorizontal: 4,
      minHeight: 32,
    },

    detailLabel: {
      color: textMuted,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      marginBottom: 3,
    },

    detailValue: {
      color: textSub,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
      letterSpacing: 0,
    },

    // --- Add Note Action & Empty State Card ---
    addNoteButton: {
      minHeight: 42,
      borderRadius: 12,
      marginTop: 2,
      marginBottom: 6,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: action,
    },

    addNoteButtonSecondary: {
      backgroundColor: isDark ? 'rgba(37, 99, 235, 0.1)' : 'rgba(37, 99, 235, 0.07)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(37, 99, 235, 0.22)' : 'rgba(37, 99, 235, 0.15)',
    },

    addNoteText: {
      color: action,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
    },

    emptyCard: {
      borderRadius: 12,
      padding: 18,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: border,
      backgroundColor: surface,
      marginTop: 6,
    },

    emptyIcon: {
      width: 46,
      height: 46,
      borderRadius: 23,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: subtleFill,
      marginBottom: 10,
    },

    emptyTitle: {
      color: text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
      textAlign: 'center',
    },

    emptySub: {
      color: textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'center',
      marginTop: 5,
    },

    // --- Quick Note Bottom Sheet ---
    noteOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0,0,0,0.58)',
      justifyContent: 'flex-end',
      zIndex: 20,
    },

    noteSheet: {
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      backgroundColor: surface,
      borderTopWidth: 1,
      borderColor: border,
      paddingHorizontal: 12,
      paddingTop: 12,
    },

    noteHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },

    noteTitle: {
      color: text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.regular,
    },

    noteClose: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: subtleFill,
    },

    noteInput: {
      minHeight: 96,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: text,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: border,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
    },

    saveNoteButton: {
      minHeight: 44,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: action,
      marginTop: 10,
    },

    saveNoteButtonDisabled: {
      opacity: 0.45,
    },

    saveNoteText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
    },

    // --- Date Picker Popup ---
    calendarOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0,0,0,0.58)',
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 16,
      zIndex: 30,
    },

    calendarContainer: {
      width: '100%',
      maxWidth: 390,
      borderRadius: 16,
      overflow: 'hidden',
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: border,
      padding: 8,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.35 : 0.16,
      shadowRadius: 22,
      elevation: 8,
    },

    calendarHeader: {
      minHeight: 38,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingLeft: 6,
      marginBottom: 4,
    },

    calendarTitle: {
      color: text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    calendarClose: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: subtleFill,
    },

    calendarTodayButton: {
      minHeight: 38,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37, 99, 235, 0.14)' : 'rgba(37, 99, 235, 0.09)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(37, 99, 235, 0.28)' : 'rgba(37, 99, 235, 0.18)',
      marginTop: 6,
    },

    calendarTodayText: {
      color: action,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // --- Semantic Color Accents (Profit, Loss, Buy, Sell, Note) ---
    primaryText: { color: text },
    mutedText: { color: textMuted },
    profitText: { color: buy },
    lossText: { color: sell },
    buyPill: { backgroundColor: T.upGlow },
    sellPill: { backgroundColor: 'rgba(239, 68, 68, 0.12)' },
    profitPill: { backgroundColor: T.upGlow },
    lossPill: { backgroundColor: 'rgba(239, 68, 68, 0.12)' },
    neutralPill: { backgroundColor: 'rgba(203, 213, 225, 0.12)' },
    notePill: { backgroundColor: 'rgba(56, 189, 248, 0.12)' },
    buyCard: { borderLeftColor: buy },
    sellCard: { borderLeftColor: sell },
    profitCard: { borderLeftColor: buy },
    lossCard: { borderLeftColor: sell },
    neutralCard: { borderLeftColor: neutral },
    noteCard: { borderLeftColor: note },
    buyText: { color: buy },
    sellText: { color: sell },
    profitTextSmall: { color: buy },
    lossTextSmall: { color: sell },
    neutralText: { color: neutral },
    noteText: { color: note },
  });
}

// Pre-cached default dark and light stylesheets so Journal screens avoid rebuilding styles.
const DARK_JOURNAL_STYLES = createJournalStyles(GDark);
const LIGHT_JOURNAL_STYLES = createJournalStyles(GLight);

// Returns a pre-cached Journal stylesheet for standard themes or builds one for custom palettes.
export function makeJournalStyles(T: ThemeColors) {
  if (T === GDark) return DARK_JOURNAL_STYLES;
  if (T === GLight) return LIGHT_JOURNAL_STYLES;
  return createJournalStyles(T);
}

export type JournalStyles = ReturnType<typeof makeJournalStyles>;
