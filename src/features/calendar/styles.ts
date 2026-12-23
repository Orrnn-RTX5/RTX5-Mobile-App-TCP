// =============================================================================
// FILE: src/features/calendar/styles.ts
//
// Light & Dark themed styles for `TradingCalendarScreen`.
// Strictly uses design system tokens (`FONT_SIZE`, `FONT_WEIGHT`, `LINE_HEIGHT`,
// `TABULAR_NUMS`, `TEXT_METRICS`) and minimum 44pt interactive touch targets.
// =============================================================================

import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../ui/theme/glass';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../ui/theme/typography';
import { CALENDAR_MIN_TOUCH_TARGET } from '../../ui/components/Calendar/styles';

export function makeTradingCalendarScreenStyles(T: ThemeColors, isDark: boolean) {
  const cardBg = isDark ? T.bgSecondary : '#FFFFFF';
  const segmentBg = isDark ? T.glass1 : '#F1F5F9';

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: T.bg,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 52,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: T.borderSubtle,
      backgroundColor: T.bg,
      gap: 8,
    },
    backButton: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 22,
    },
    backButtonPressed: {
      backgroundColor: T.glass3,
    },
    topBarTitleWrap: {
      flex: 1,
      minWidth: 0,
    },
    topBarTitle: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: LETTER_SPACING.subtle,
      ...TEXT_METRICS,
    },
    topBarSubtitle: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },
    weekStartChip: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 22,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: T.border,
    },
    weekStartChipText: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },
    body: {
      flex: 1,
      paddingHorizontal: 14,
      paddingTop: 10,
      minHeight: 0,
    },
    modeRail: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: segmentBg,
      borderRadius: 12,
      padding: 3,
      marginBottom: 10,
      borderWidth: 1,
      borderColor: T.borderSubtle,
      gap: 4,
    },
    modeTab: {
      flex: 1,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
      paddingVertical: 8,
      borderRadius: 9,
    },
    modeTabActive: {
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: T.border,
    },
    modeTabText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
      ...TEXT_METRICS,
    },
    modeTabTextActive: {
      color: T.accent,
      fontWeight: FONT_WEIGHT.semibold,
    },
    summaryCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      paddingHorizontal: 14,
      paddingVertical: 8,
      marginBottom: 10,
      borderRadius: 12,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: T.border,
      gap: 10,
    },
    summaryText: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    clearButton: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
      borderRadius: 10,
    },
    clearButtonText: {
      color: T.accent,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },
    eventDetailBanner: {
      marginTop: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: T.borderHi,
    },
    eventDetailHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    eventDetailTitle: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
    eventDetailMeta: {
      marginTop: 4,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    historyLoadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 8,
    },
    historyList: {
      marginTop: 8,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: T.borderSubtle,
      gap: 4,
    },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    historyRowDate: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    historyRowValue: {
      flex: 1,
      minWidth: 0,
      textAlign: 'right',
      color: T.text,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    calendarFlex: {
      flex: 1,
      minHeight: 0,
    },
  });
}

export type TradingCalendarScreenStyles = ReturnType<typeof makeTradingCalendarScreenStyles>;
