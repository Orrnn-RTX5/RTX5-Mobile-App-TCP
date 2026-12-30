// =============================================================================
// FILE: src/ui/components/Screen.tsx
// PURPOSE: Foundational screen wrapper component used across all tabs and
//   detail screens to apply theme background color, safe-area bottom/side
//   insets, and optional keyboard-avoiding scroll behavior.
// UI ROLE:
//   - Provides `ScreenSideInsetsContext` (`useScreenSideInsetsHandled`) so child
//     components like `AppHeader` know left/right landscape safe-area insets
//     have already been applied and avoid double-padding.
//   - When `scroll={true}`, wraps content in a `KeyboardAvoidingView` +
//     `ScrollView` with persistent tap handling; when `scroll={false}`, renders
//     a flex-1 `View` container ready for fixed layouts or virtualized lists.
// =============================================================================

/**
 * Uses useSafeAreaInsets for precise inset control on every phone form factor.
 * Exports SCREEN_H_PAD so every screen uses the same horizontal padding constant.
 */

// Import React context utilities (`createContext`, `useContext`) and `PropsWithChildren` type.
import { createContext, useContext, type PropsWithChildren } from 'react';

// Import React Native layout, keyboard-avoidance, scroll, and styling primitives.
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type ViewProps,
  ViewStyle,
} from 'react-native';

// Import `useSafeAreaInsets` to read device bottom home-indicator and left/right cutout insets.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import the active theme palette hook for the screen background color (`T.bg`).
import { useTheme } from '../theme/useTheme';

/** Consistent horizontal padding used by every screen in the app */
export const SCREEN_H_PAD = 16;

// Context boolean indicating whether an ancestor `Screen` has already applied left/right safe-area insets.
const ScreenSideInsetsContext = createContext(false);

/** Shared headers skip side insets when their parent Screen already applied them. */
export const useScreenSideInsetsHandled = () => useContext(ScreenSideInsetsContext);

// Props accepted by the `Screen` wrapper component.
type ScreenProps = PropsWithChildren<{
  /** Wrap content in a ScrollView */
  scroll?: boolean;

  /** Extra style on the inner container */
  style?: ViewStyle;

  /** Skip bottom safe-area padding (e.g. when FlatList handles its own padding) */
  noBottomInset?: boolean;

  /** Opt out only when the screen already applies left/right safe-area insets. */
  noSideInset?: boolean;

  /** Optional native layout acknowledgement for retained route handoffs. */
  onLayout?: ViewProps['onLayout'];

  /** Keep a native root when a caller needs a reliable onLayout signal. */
  collapsable?: boolean;
}>;

// Render a theme-colored, safe-area-aware screen container (scrollable or fixed).
export function Screen({
  // Screen body elements.
  children,

  // Optional `collapsable` flag forwarded to the root native View.
  collapsable,

  // When `true`, omits bottom safe-area padding (useful when a inner list manages its own bottom inset).
  noBottomInset = false,

  // When `true`, skips applying left/right safe-area insets on this wrapper.
  noSideInset = false,

  // Optional `onLayout` callback fired when the root native view finishes layout.
  onLayout,

  // When `true`, wraps `children` in a `KeyboardAvoidingView` and vertical scroll container.
  scroll = false,

  // Optional style overrides applied to the content container.
  style,
}: ScreenProps) {
  // Read the active theme palette (`T.bg` sets the root screen canvas color).
  const T = useTheme();

  // Read hardware safe-area insets (top, bottom, left, right).
  const insets = useSafeAreaInsets();

  // Check whether an outer `Screen` wrapper already applied horizontal safe-area insets.
  const parentHandlesSides = useScreenSideInsetsHandled();

  // Apply left/right insets only if neither disabled via `noSideInset` nor already handled by a parent `Screen`.
  const handleSides = !noSideInset && !parentHandlesSides;

  // Flatten caller `style` (when non-scrolling) so any explicit `paddingLeft`/`paddingRight` can be added to the safe-area inset.
  const rootStyle = scroll ? undefined : StyleSheet.flatten(style);

  // Extract caller-specified left padding (falling back to `paddingHorizontal` or `padding` or `0`).
  const leftPadding = rootStyle?.paddingLeft ?? rootStyle?.paddingHorizontal ?? rootStyle?.padding ?? 0;

  // Extract caller-specified right padding (falling back to `paddingHorizontal` or `padding` or `0`).
  const rightPadding = rootStyle?.paddingRight ?? rootStyle?.paddingHorizontal ?? rootStyle?.padding ?? 0;

  // Build horizontal safe-area padding object when landscape/cutout side insets are present.
  const sidePadding = handleSides && (insets.left > 0 || insets.right > 0)
    ? {
      paddingLeft: insets.left + (typeof leftPadding === 'number' ? leftPadding : 0),
      paddingRight: insets.right + (typeof rightPadding === 'number' ? rightPadding : 0),
    }
    : undefined;

  // Compute bottom safe-area padding (0 when `noBottomInset` is true, otherwise at least 8px or `insets.bottom`).
  const bottomPad = noBottomInset ? 0 : Math.max(insets.bottom, 8);

  // Scrollable screen variant: wrap content in `KeyboardAvoidingView` on iOS (on Android,
  // `behavior` is `undefined` and `AndroidKeyboardInsetHost` drives smooth IME avoidance,
  // so using a plain `View` avoids idle `KeyboardAvoidingView` listeners committing mid-glide).
  if (scroll) {
    const scrollContent = (
      <ScrollView
        style={[styles.base, { backgroundColor: T.bg }]}
        contentContainerStyle={[{ paddingBottom: bottomPad + 24 }, style]}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        removeClippedSubviews={false}
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    );

    return (
      // Mark side insets as handled for any descendant `AppHeader` or nested `Screen`.
      <ScreenSideInsetsContext.Provider value={parentHandlesSides || !noSideInset}>
        {Platform.OS === 'ios' ? (
          <KeyboardAvoidingView
            collapsable={collapsable}
            onLayout={onLayout}
            style={[styles.safe, { backgroundColor: T.bg }, sidePadding]}
            behavior="padding"
          >
            {scrollContent}
          </KeyboardAvoidingView>
        ) : (
          <View
            collapsable={collapsable}
            onLayout={onLayout}
            style={[styles.safe, { backgroundColor: T.bg }, sidePadding]}
          >
            {scrollContent}
          </View>
        )}
      </ScreenSideInsetsContext.Provider>
    );
  }

  // Non-scrolling screen variant: render a flex-1 View with theme background and safe-area padding.
  return (
    <ScreenSideInsetsContext.Provider value={parentHandlesSides || !noSideInset}>
      <View
        collapsable={collapsable}
        onLayout={onLayout}
        style={[
          styles.safe,
          { backgroundColor: T.bg, paddingBottom: bottomPad },
          style,
          sidePadding,
        ]}
      >
        {children}
      </View>
    </ScreenSideInsetsContext.Provider>
  );
}

// Base flex-fill container styles with `minWidth: 0` and `minHeight: 0` to prevent flex overflow.
const styles = StyleSheet.create({
  safe: { flex: 1, minWidth: 0, minHeight: 0 },
  base: { flex: 1, minWidth: 0, minHeight: 0 },
});
