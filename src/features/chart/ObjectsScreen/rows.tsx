// =============================================================================
// FILE: rows.tsx
//
// What this file does:
// Two simple list rows used on the Objects screen:
// 1. ActionRow: a tappable row with a coloured icon, a title, a small description and an arrow on
//    the right (for example "Add object", "Add text").
// 2. ToggleRow: a row with a title, a description and an on/off switch (for example "Locked all",
//    "Hidden all").
//
// The look comes from the Objects screen styles passed in as a prop. Used by ObjectsHomeView and
// ObjectsScreen.
// =============================================================================

// The app's quick-response tappable area, used in place of the normal one.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import React from 'react';
import { Switch, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { DrawingIconComponent } from './drawingMeta';
import type { ObjectsScreenStyles } from './styles';

/**
 * A tappable row: coloured icon, title, description and an arrow. An optional thin line (divider)
 * is drawn under it to separate it from the next row.
 */
export const ActionRow = React.memo(function ActionRow({
  label,
  description,
  accent,
  Icon,
  onPress,
  showDivider,
  styles,
  isDark,
}: {
  label: string;
  description: string;
  accent: string;
  Icon: DrawingIconComponent;
  onPress: () => void;
  showDivider?: boolean;
  styles: ObjectsScreenStyles;
  isDark: boolean;
}) {
  return (
    <>
      {/* The row darkens a little while the finger is on it. */}
      <Pressable style={({ pressed }) => [styles.actionRow, pressed && styles.rowPressed]} onPress={onPress}>
        {/* Left side: icon and text. */}
        <View style={styles.rowLeft}>
          {/* Icon in a square with a very light tint of the accent colour (the "18" adds
              transparency). */}
          <View style={[styles.rowIconWrap, { backgroundColor: `${accent}18` }]}>
            <Icon color={accent} />
          </View>

          {/* Title and description text. */}
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>{label}</Text>
            <Text style={styles.rowSubtitle}>{description}</Text>
          </View>
        </View>

        {/* Arrow on the right that says "this opens something". */}
        <Ionicons name="chevron-forward" size={18} color={isDark ? '#475569' : '#94A3B8'} />
      </Pressable>

      {/* Optional thin divider line under the row. */}
      {showDivider ? <View style={styles.panelDivider} /> : null}
    </>
  );
});

/**
 * A row with a title, a description and an on/off switch.
 */
export const ToggleRow = React.memo(function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  styles,
  isDark,
}: {
  label: string;
  description: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  styles: ObjectsScreenStyles;
  isDark: boolean;
}) {
  return (
    <View style={styles.toggleRow}>
      {/* Title and description text. */}
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{label}</Text>
        <Text style={styles.rowSubtitle}>{description}</Text>
      </View>

      {/* The switch: blue when on, grey when off. */}
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: isDark ? '#1E1E1E' : '#CBD5E1', true: '#3B82F6' }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
});
