// =============================================================================
// FILE: IndicatorConfigPrimitives.tsx
//
// Small shared building blocks for the indicator settings screens. An indicator is an extra line
// or study drawn on the chart, such as a moving average or RSI. These screens look like the ones
// in MetaTrader 5 (MT5). Pieces, in order:
// - LinePreview: a short sample line that shows a color, thickness and line style.
// - SectionHeader: a small grey title in capitals above a group of settings.
// - Card: the rounded box that holds a group of rows.
// - Separator: a thin line between rows.
// - Row: one settings row with a label on the left and a value, a custom part and an arrow on the
//   right.
// - MT5_COLOR_PALETTE: the list of preset colors the user can pick from.
// Used by IndicatorConfigScreen (ConfigBody.tsx), IndicatorLineStyleScreen.tsx and
// IndicatorLevelScreen.tsx.
// =============================================================================

// Imports: the fast button, icons, React Native parts, SVG drawing (for the sample line), the
// theme color type, and the line style type.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

/**
 * Shared primitives for MT5-style indicator configuration screens.
 * Line preview, row chrome, section headers, and MT5 color palette.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View, ViewStyle } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { ThemeColors } from '../../../ui/theme/glass';
import { LineStyle } from '../indicatorRegistry';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

/**
 * A short sample line (60 points wide by default) drawn with the chosen color, thickness and
 * style.
 */
export function LinePreview({
  color,
  style,
  width,
  previewWidth = 60,
}: {
  color: string;
  style: LineStyle;
  width: number;
  previewWidth?: number;
}) {
  // Turn the style name into a dash pattern: dash and gap lengths in points. Solid has no pattern.
  // The last case is "dash dot dot".
  const strokeDasharray =
    style === 'solid' ? undefined
    : style === 'dashed' ? '6,4'
    : style === 'dotted' ? '2,3'
    : style === 'dashdot' ? '6,3,2,3'
    : '6,3,2,3,2,3';

  return (
    // A small drawing area with one flat line across its middle, with rounded ends.
    <Svg width={previewWidth} height={12}>
      <Line
        x1={0}
        y1={6}
        x2={previewWidth}
        y2={6}
        stroke={color}
        strokeWidth={width}
        strokeDasharray={strokeDasharray}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/**
 * Grey title in capital letters above a group of settings.
 */
export function SectionHeader({
  title,
  isDark,
}: {
  title: string;
  isDark: boolean;
}) {
  return (
    <View style={s.sectionHeader}>
      <Text style={[s.sectionTitle, { color: isDark ? '#94A3B8' : '#64748B' }]}>
        {title.toUpperCase()}
      </Text>
    </View>
  );
}

/**
 * Rounded box with a thin border that holds a group of rows. Dark or light colors follow the
 * theme.
 */
export function Card({
  children,
  isDark,
  style,
}: {
  children: React.ReactNode;
  isDark: boolean;
  style?: ViewStyle;
}) {
  return (
    <View
      style={[
        s.card,
        {
          backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
          borderColor: isDark ? 'rgba(255,255,255,0.10)' : '#EEF2F7',
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * Thin divider line between rows. It starts a little in from the left edge ("inset").
 */
export function Separator({ isDark, inset = 14 }: { isDark: boolean; inset?: number }) {
  return (
    <View
      style={{
        height: StyleSheet.hairlineWidth,
        backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#EEF2F7',
        marginLeft: inset,
      }}
    />
  );
}

/**
 * One settings row: a label on the left; on the right an optional value text, an optional custom
 * part (for example a color dot or a line preview), and an arrow when the row can be tapped.
 */
export function Row({
  label,
  rightText,
  rightNode,
  onPress,
  T,
  isDark,
  showChevron = true,
}: {
  label: string;
  rightText?: string;
  rightNode?: React.ReactNode;
  onPress?: () => void;
  T: ThemeColors;
  isDark: boolean;
  showChevron?: boolean;
}) {
  // The inside of the row, the same whether or not it can be tapped.
  const content = (
    <>
      <Text style={[s.rowLabel, { color: T.text }]}>{label}</Text>
      <View style={s.rowRight}>
        {/* Value text, for example "14" or "Close". */}
        {rightText !== undefined && (
          <Text style={[s.rowValue, { color: isDark ? '#94A3B8' : '#64748B' }]}>
            {rightText}
          </Text>
        )}
        {rightNode}

        {/* Arrow on the right, only for rows that open something. */}
        {showChevron && onPress && (
          <Ionicons name="chevron-forward" size={16} color="#64748B" />
        )}
      </View>
    </>
  );

  // Rows with no tap action are plain boxes.
  if (!onPress) {
    return <View style={s.row}>{content}</View>;
  }

  return (
    // Rows with a tap action get a light background while pressed.
    <Pressable
      style={({ pressed }) => [
        s.row,
        pressed && {
          backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)',
        },
      ]}
      onPress={onPress}
    >
      {content}
    </Pressable>
  );
}

// The 32 preset colors, as color codes, shown in the color picker grid.
// MT5 preset color palette
export const MT5_COLOR_PALETTE: string[] = [
  '#000000', '#7F7F7F', '#880015', '#ED1C24', '#FF7F27', '#FFF200',
  '#22B14C', '#00A2E8', '#3F48CC', '#A349A4', '#FFFFFF', '#C3C3C3',
  '#B97A57', '#FFAEC9', '#FFC90E', '#EFE4B0', '#B5E61D', '#99D9EA',
  '#7092BE', '#C8BFE7', '#FF0000', '#00FF00', '#0000FF', '#FFFF00',
  '#FF00FF', '#00FFFF', '#FFA500', '#800080', '#008000', '#000080',
  '#800000', '#808000',
];

// Styles of these pieces.
const s = StyleSheet.create({
  // Space around a section title, and the small, wide-spaced title text.
  sectionHeader: {
    paddingHorizontal: 20,
    marginTop: 24,
    marginBottom: 10,
  },

  sectionTitle: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 1.1,
  },

  // Rounded card with side margins; it clips its rows to the round corners.
  card: {
    marginHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },

  // One row: at least 52 points high, label and right part side by side.
  row: {
    minHeight: 52,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  // Label takes the free space; the right part groups value, custom part and arrow.
  rowLabel: {
    flex: 1,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.medium,
  },

  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  // Value text with digits of equal width so numbers line up.
  rowValue: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },
});
