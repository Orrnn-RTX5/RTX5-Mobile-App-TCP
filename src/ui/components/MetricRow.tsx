// =============================================================================
// FILE: src/ui/components/MetricRow.tsx
// PURPOSE: Reusable horizontal key-value row (`[Label] ... [Value]`) used to
//   display account summary metrics, margin figures, and contract details.
// UI ROLE:
//   - Renders a left-aligned metric description (`label`) and a right-aligned
//     tabular-numeral metric value (`value`).
//   - Supports a `compact` variant (smaller typography for dense breakdowns),
//     an optional bottom border divider (`withDivider`), and a high-contrast
//     `white` text override for dark surfaces.
// =============================================================================


// Import core React Native layout (`View`), text (`Text`), and stylesheet (`StyleSheet`) primitives.
import { StyleSheet, Text, View } from 'react-native';

// Import design-system spacing and global typography tokens.
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, MAX_FONT_SIZE_MULTIPLIER, TEXT_METRICS, TYPE, spacing } from '../theme/index';

// Import active theme palette hook for text and border colors.
import { useTheme } from '../theme/useTheme';

// Import dark-mode flag hook to support the dark-theme `white` text override.
import { useIsDarkTheme } from '../../state/themeMode';

// Props contract for `MetricRow`.
type Props = {
  // Left-side metric name (e.g. "Balance", "Equity", "Free Margin").
  label: string;

  // Right-side formatted metric value (e.g. "10,450.00", "125.4%").
  value: string;

  // When `true`, uses smaller 12px/13px typography for dense detail sections.
  compact?: boolean;

  // When `true`, draws a 1px bottom border divider underneath the row.
  withDivider?: boolean;

  // When `true` in dark mode, forces both label and value text to pure white (`#FFFFFF`).
  white?: boolean;
};

// Render a space-between horizontal row showing a metric label on the left and tabular value on the right.
export function MetricRow({ label, value, compact = false, withDivider = false, white = false }: Props) {
  // Read the current theme color palette.
  const T = useTheme();

  // Check whether the app is currently in dark mode.
  const isDark = useIsDarkTheme();

  // Use pure white in dark mode when `white` is requested; otherwise use muted theme text for the label.
  const labelColor = white && isDark ? '#FFFFFF' : T.textMuted;

  // Use pure white in dark mode when `white` is requested; otherwise use primary theme text for the value.
  const valueColor = white && isDark ? '#FFFFFF' : T.text;

  // Render the horizontal row container with optional compact padding and bottom border divider.
  return (
    <View style={[styles.row, compact && styles.rowCompact, withDivider && { borderBottomWidth: 1, borderBottomColor: T.borderMedium }]}>
      {/* Left-aligned metric label */}
      <Text
        style={[styles.label, { color: labelColor }, compact && styles.labelCompact]}
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
      >
        {label}
      </Text>

      {/* Right-aligned tabular-numeral metric value */}
      <Text
        style={[styles.value, { color: valueColor }, compact && styles.valueCompact]}
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
      >
        {value}
      </Text>
    </View>
  );
}

// Static styles for normal and compact metric rows.
const styles = StyleSheet.create({
  // Base horizontal flex row with medium horizontal padding and space-between alignment.
  row: {
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },

  // Vertical padding override when `compact` mode is enabled.
  rowCompact: {
    paddingVertical: 4,
  },

  // Default global typography for the left-side metric label.
  label: {
    ...TYPE.rowTitle,
    fontWeight: FONT_WEIGHT.regular,
    flexShrink: 1,
  },

  // Compact caption typography for the left-side metric label.
  labelCompact: {
    fontSize: FONT_SIZE.sm,
    lineHeight: 16,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },

  // Default tabular-numeral typography for the right-side metric value so digits align vertically across rows.
  value: {
    ...TYPE.rowValue,
    flexShrink: 1,
    textAlign: 'right',
  },

  // Compact tabular-numeral typography for the right-side metric value.
  valueCompact: {
    ...TYPE.dataValueStrong,
    letterSpacing: LETTER_SPACING.normal,
  },
});
