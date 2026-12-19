// =============================================================================
// FILE: src/features/settings/SettingsBackBar.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a slim custom top navigation bar with a back arrow and optional
// centered title for Settings screens that hide the default stack header.
// =============================================================================

/**
 * Slim back navigation row used by enterprise settings screens that hide the
 * default Stack header in favor of the in-screen hero heading.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../ui/theme/useTheme';
import { FastPressable } from '../../ui/components/FastPressable';
import { TYPE, spacing } from '../../ui/theme/index';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import { safeRouterBack } from '../../utils/navigation';

/**
 * A reusable custom navigation bar component with a back button for settings screens.
 */
export function SettingsBackBar({ title }: { title?: string }) {
  const T = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const barHeight = 48;

  return (
    <View
      style={[
        styles.row,
        {
          minHeight: insets.top + barHeight,
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: Math.max(spacing.sm, insets.right),
        },
      ]}
    >
      {/* Immediate-response back button falling back to the main Settings tab if stack history is empty */}
      <FastPressable
        onPress={() => safeRouterBack(router, '/(tabs)/settings')}
        activateOnPressIn
        activateOnTouchStart
        latencyLabel="settings.back"
        latencyBudgetMs={50}
        hitSlop={15}
        unstable_pressDelay={0}
        style={styles.button}
        accessibilityRole="button"
        accessibilityLabel="Go back"
      >
        <Ionicons name="arrow-back" size={24} color={T.text} />
      </FastPressable>

      {/* Centered title overlay kept non-interactive so it never blocks touches on the back button */}
      <View
        style={[
          styles.titleWrap,
          {
            top: insets.top,
            minHeight: barHeight,
            paddingLeft: 72 + insets.left,
            paddingRight: 72 + insets.right,
          },
        ]}
        pointerEvents="none"
      >
        {title ? (
          <Text
            style={[styles.title, { color: T.text }]}
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          >
            {title}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

// Header bar layout and centered title typography styles.
const styles = StyleSheet.create({
  row: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
  },

  button: {
    width: 52,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },

  titleWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },

  title: {
    ...TYPE.screenTitle,
  },
});
