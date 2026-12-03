// =============================================================================
// FILE: src/features/settings/SettingsScreen/SettingRow.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders one reusable inset-grouped row inside SettingsScreen: a refined
// translucent-tinted squircle icon tile with a hairline border and crisp glyph
// on the left (or a custom icon tile such as the Charts glyph or RTX5 logo),
// a title with an optional subtitle, and on the right either a custom control
// (such as a toggle switch) or an optional notification badge + disclosure chevron.
// =============================================================================

import React from 'react';
import { Platform, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FastPressable } from '../../../ui/components/FastPressable';
import type { ThemeColors } from '../../../ui/theme/glass';
import type { SettingsStyles } from './styles';

// Generous press-retention area so slight finger drift during a quick tap still triggers the row.
const SETTINGS_ROW_PRESS_RETENTION_OFFSET = { top: 8, bottom: 8, left: 18, right: 18 } as const;

/**
 * A reusable UI list row component used across the settings screen to display
 * individual configurable options inside rounded inset-grouped cards.
 */
export const SettingRow = React.memo(function SettingRow({
  icon,
  iconElement,
  color,
  iconBg,
  iconBorderColor,
  title,
  sub,
  badge,
  rightElement,
  chevronColor,
  onPress,
  onPressIn,
  onTouchStart,
  activateOnPressIn,
  activateOnTouchStart,
  T,
  styles,
}: {
  icon?: any;
  iconElement?: React.ReactNode;
  color: string;
  iconBg?: string;
  iconBorderColor?: string;
  title: string;
  sub?: string;
  badge?: string;
  rightElement?: React.ReactNode;
  chevronColor?: string;
  onPress?: () => void;
  onPressIn?: () => void;
  onTouchStart?: () => void;
  activateOnPressIn?: boolean;
  activateOnTouchStart?: boolean;
  T: ThemeColors;
  styles: SettingsStyles;
}) {
  const resolvedChevronColor = chevronColor ?? T.textMuted;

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
      {/* Leading institutional tinted squircle icon tile (or custom badge element) */}
      {iconElement ? (
        <View style={[styles.iconBoxCustom, iconBg ? { backgroundColor: iconBg } : null, iconBorderColor ? { borderColor: iconBorderColor } : null]}>
          {iconElement}
        </View>
      ) : (
        <View
          style={[
            styles.iconBox,
            {
              backgroundColor: iconBg ?? `${color}1A`,
              borderColor: iconBorderColor ?? `${color}2E`,
            },
          ]}
        >
          <Ionicons name={icon} size={19} color={color} />
        </View>
      )}

      {/* Primary option title and optional secondary description */}
      <View style={styles.rowTextWrap}>
        <Text style={styles.rowTitle} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={styles.rowSub} numberOfLines={1}>{sub}</Text> : null}
      </View>

      {/* Trailing area: either a custom right control (like a Switch) or a badge + chevron arrow */}
      <View style={styles.rowRight}>
        {rightElement ? rightElement : (
          <>
            {badge ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{badge}</Text>
              </View>
            ) : null}
            <Ionicons name="chevron-forward" size={16} color={resolvedChevronColor} />
          </>
        )}
      </View>
    </FastPressable>
  );
});
