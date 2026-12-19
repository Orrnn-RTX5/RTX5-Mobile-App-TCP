// =============================================================================
// FILE: src/ui/components/SectionHeader.tsx
// PURPOSE: Reusable horizontal section divider bar (`[Title] ... [RightLabel]`)
//   used to separate grouped content blocks in trading and settings screens.
// UI ROLE:
//   - Renders a full-width glass-tinted strip (`T.glass1`) with 1px top and
//     bottom borders (`T.border`), a bold 17px left-aligned section `title`,
//     and a muted 13px right-aligned indicator (`rightLabel`, defaulting to
//     `'•••'`).
// =============================================================================


// Import core React Native layout (`View`), text (`Text`), stylesheet (`StyleSheet`), and accessibility types.
import { type AccessibilityRole, StyleSheet, Text, View } from 'react-native';

// Import active theme hook for glass fill, border, and text colors.
import { useTheme } from '../theme/useTheme';

// Import design-system spacing and global typography tokens.
import { FONT_SIZE, FONT_WEIGHT, LETTER_SPACING, TEXT_METRICS, TYPE, spacing } from '../theme/index';

// Props accepted by `SectionHeader`.
type SectionHeaderProps = {
  // Primary section title displayed on the left side of the header bar.
  title: string;

  // Optional secondary text or indicator displayed on the right side (defaults to `'•••'`).
  rightLabel?: string;

  // Optional accessibility role override for the heading text (defaults to `'header'`).
  accessibilityRole?: AccessibilityRole;
};

// Render a bordered horizontal section header bar with a left title and right label.
export function SectionHeader({
  title,
  rightLabel = '•••',
  accessibilityRole,
}: SectionHeaderProps) {
  // Read the active theme color palette.
  const T = useTheme();

  // Render the space-between row with subtle top/bottom borders and glass background tint.
  return (
    <View style={[styles.wrap, { backgroundColor: T.glass1, borderColor: T.border }]}>
      {/* Left-aligned section title */}
      <Text accessibilityRole={accessibilityRole ?? 'header'} style={[styles.title, { color: T.text }]}>{title}</Text>

      {/* Right-aligned muted label or three-dot indicator */}
      <Text style={[styles.dots, { color: T.textMuted }]}>{rightLabel}</Text>
    </View>
  );
}

// Static layout and typography styles for `SectionHeader`.
const styles = StyleSheet.create({
  // Full-width horizontal bar with medium horizontal padding, 10px vertical padding, and 1px top/bottom borders.
  wrap: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderBottomWidth: 1,
  },

  // Global section title typography.
  title: {
    ...TYPE.sectionTitle,
  },

  // Compact right-side label typography.
  dots: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    letterSpacing: LETTER_SPACING.caps,
    ...TEXT_METRICS,
  },
});
