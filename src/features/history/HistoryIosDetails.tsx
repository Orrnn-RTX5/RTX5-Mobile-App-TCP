// =============================================================================
// FILE: src/features/history/HistoryIosDetails.tsx
//
// The iPhone look of the History screen's account details. Android does not use this file.
//
// On Android the details (Account ID, Deposit, Closed P/L, Commission, Range) are a
// two-column grid inside a card. On iOS they are a plain list, one item per line: the name on the
// left and the value on the right, the same way the Trade screen lists Balance, Equity and Margin.
// There is no card and there are no lines between the items.
//
// Range is not in this list. The summary lines under it already show the period chosen from the
// clock in the title bar. Android's Range cell still opens the date filter.
//
// Used by HistoryScreen.tsx (inside the list header, so the list scrolls it away under the
// Balance row).
// =============================================================================

import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, spacing } from '../../ui/theme/index';
import { fmt } from '../../utils/format';

// One line: the name on the left, the value on the right.
function DetailLine({
  label,
  value,
  labelColor,
  valueColor,
}: {
  label: string;
  value: string;
  labelColor: string;
  valueColor: string;
}) {
  return (
    <View style={styles.line}>
      <Text numberOfLines={1} style={[styles.label, { color: labelColor }]}>{label}:</Text>
      <Text numberOfLines={1} style={[styles.value, { color: valueColor }]}>{value}</Text>
    </View>
  );
}

/**
 * The account details as a vertical list. It shows the same values, formatted the same way, as
 * the Android grid.
 */
export const HistoryIosDetailsList = memo(function HistoryIosDetailsList({
  T,
  t,
  accountLogin,
  deposit,
  closedPnl,
  closedCommission,
}: {
  T: ThemeColors;
  t: (key: string) => string;
  accountLogin: string;
  deposit: number;
  closedPnl: number;
  closedCommission: number;
}) {
  return (
    <View style={styles.list}>
      <DetailLine label={t('Account ID')} value={accountLogin} labelColor={T.text} valueColor={T.text} />
      <DetailLine label={t('Deposit')} value={fmt.int(deposit)} labelColor={T.text} valueColor={T.text} />

      {/* Closed profit/loss: blue when zero or more, red when negative. */}
      <DetailLine
        label={t('Closed P/L')}
        value={fmt.pnl(closedPnl)}
        labelColor={T.text}
        valueColor={closedPnl >= 0 ? T.up : T.down}
      />
      <DetailLine label={t('Commission')} value={fmt.pnl(closedCommission)} labelColor={T.text} valueColor={T.text} />
    </View>
  );
});

const styles = StyleSheet.create({
  // The list. Its side padding lines the text up with the Balance row above it.
  list: {
    paddingHorizontal: spacing.md + 12,
    paddingTop: 2,
    paddingBottom: 0,
    gap: 5,
  },

  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    minHeight: 22,
  },

  // The name keeps its full width; a long value (a long date range) is the part that gets cut.
  label: {
    flexShrink: 0,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.regular,
  },

  value: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },
});
