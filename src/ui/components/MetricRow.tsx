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

/**
 * Reusable React Native UI component: MetricRow.
 */

// Import core React Native layout (`View`), text (`Text`), and stylesheet (`StyleSheet`) primitives.
import { StyleSheet, Text, View } from 'react-native';

// Import design-system spacing tokens (`spacing.md`).
import { spacing } from '../theme/index';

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
      <Text style={[styles.label, { color: labelColor }, compact && styles.labelCompact]}>{label}</Text>

      {/* Right-aligned tabular-numeral metric value */}
      <Text style={[styles.value, { color: valueColor }, compact && styles.valueCompact]}>{value}</Text>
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
  },

  // Vertical padding override when `compact` mode is enabled.
  rowCompact: {
    paddingVertical: 8,
  },

  // Default 15px medium-weight typography for the left-side metric label.
  label: {
    fontSize: 15,
    fontWeight: '500',
  },

  // Compact 12px subtext typography for the left-side metric label.
  labelCompact: {
    fontSize: 12, // Standard subtext
    fontWeight: '500',
  },

  // Default 15px semi-bold tabular-numeral typography for the right-side metric value so digits align vertically across rows.
  value: {
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },

  // Compact 13px semi-bold typography for the right-side metric value.
  valueCompact: {
    fontSize: 13, // Values slightly larger than 12
    fontWeight: '600', // Standard value weight
    letterSpacing: 0,
  },
});
