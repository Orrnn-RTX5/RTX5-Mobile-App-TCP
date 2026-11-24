// =============================================================================
// FILE: src/features/settings/SettingsScreen/SettingRow.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders one reusable row inside SettingsScreen: a tinted left icon square,
// a title with an optional subtitle, and on the right either a custom control
// (such as a toggle switch) or an optional notification badge + chevron arrow.
// =============================================================================

import React from 'react';
import { Platform, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { FastPressable } from '../../../ui/components/FastPressable';
import type { ThemeColors } from '../../../ui/theme/glass';
import type { SettingsStyles } from './styles';

// Generous press-retention area so slight finger drift during a quick tap still triggers the row.
const SETTINGS_ROW_PRESS_RETENTION_OFFSET = { top: 8, bottom: 8, left: 18, right: 18 } as const;

/**
 * A reusable UI list row component used across the settings screens to display individual configurable options.
 */
export const SettingRow = React.memo(function SettingRow({
  icon,
  color,
  title,
  sub,
  badge,
  rightElement,
  onPress,
  onPressIn,
  onTouchStart,
  activateOnPressIn,
  activateOnTouchStart,
  T,
  styles,
}: {
  icon: any;
  color: string;
  title: string;
  sub?: string;
  badge?: string;
  rightElement?: React.ReactNode;
  onPress?: () => void;
  onPressIn?: () => void;
  onTouchStart?: () => void;
  activateOnPressIn?: boolean;
  activateOnTouchStart?: boolean;
  T: ThemeColors;
  styles: SettingsStyles;
}) {
  return (
    <FastPressable
      style={({ pressed }) => [
        styles.row,
        !rightElement && pressed && styles.rowPressed,
      ]}
      latencyLabel={`settings.row.${title}`}
      onPress={onPress}
      onPressIn={onPressIn}
      onTouchStart={onTouchStart}
      activateOnPressIn={activateOnPressIn}
      activateOnTouchStart={activateOnTouchStart}
      pressRetentionOffset={SETTINGS_ROW_PRESS_RETENTION_OFFSET}
      unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
      android_ripple={rightElement ? undefined : { color: `${color}24` }}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      {/* Leading tinted icon badge */}
      <View style={[styles.iconBox, { backgroundColor: `${color}1A` }, styles.iconBoxTint]}>
        <Ionicons name={icon} size={20} color={color} />
      </View>

      {/* Primary option title and optional secondary description */}
      <View style={styles.rowTextWrap}>
        <Text style={styles.rowTitle}>{title}</Text>
        {sub && <Text style={styles.rowSub}>{sub}</Text>}
      </View>

      {/* Trailing area: either a custom right control (like a Switch) or a badge + chevron arrow */}
      <View style={styles.rowRight}>
        {rightElement ? rightElement : (
          <>
            {badge && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{badge}</Text>
              </View>
            )}
            <Ionicons name="chevron-forward" size={16} color={T.textMuted} />
          </>
        )}
      </View>
    </FastPressable>
  );
});
