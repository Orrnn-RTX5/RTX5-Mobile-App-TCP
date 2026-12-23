// =============================================================================
// FILE: src/ui/components/AppHeader.tsx
// PURPOSE: Shared top navigation header bar rendered at the top of primary tab
//   screens and sidebar destination screens (Quotes, Chart, Trade, History,
//   Messages, Settings, Economic Calendar, etc.).
// UI ROLE:
//   - Automatically pads below the device status bar / notch / Dynamic Island
//     using `useSafeAreaInsets()`.
//   - Left slot: renders the global staggered hamburger menu button (`AppMenuIcon`)
//     that opens the slide-out `SidebarDrawer` immediately on touch-start
//     (Android) or tap release (iOS) and dismisses any open bottom action sheet.
//   - Center slot: renders the screen title (`title`), visually centered between
//     equal-width left and right slots so the title never shifts off-center.
//   - Right slot: renders optional screen-specific action buttons (`rightActions`,
//     such as symbol search/add buttons on Quotes or filter/clear icons).
// =============================================================================

// Import the low-latency `FastPressable` wrapper aliased as `Pressable` for instant hamburger button response.
import { FastPressable as Pressable } from './FastPressable';

/**
 * AppHeader — Shared header component for all tab screens.
 *
 * Design goals:
 * - Auto-sizes for every phone: uses useSafeAreaInsets() so status bar height
 *   is handled correctly on both Android (no notch) and iOS (notch/dynamic island).
 * - Reserves a left gutter for the global hamburger menu button.
 *   This prevents the title ever overlapping the menu icon.
 * - Title is always visually centered between the left gutter and the optional
 *   right actions zone.
 * - Right actions slot accepts any ReactNode (icon buttons, badges, etc).
 * - `noBorder` prop: use on screens where content scrolls under the header.
 */

// Import React and hooks (`ReactNode` for slot typing, `useCallback` for memoized press handlers).
import React, { ReactNode, useCallback } from 'react';

// Import core React Native primitives for platform detection, stylesheet creation, text, and layout containers.
import { Platform, StyleSheet, Text, View, ViewStyle } from 'react-native';

// Import the vector 3-bar staggered hamburger menu icon component.
import { AppMenuIcon } from './AppMenuIcon';

// Import safe-area inset hook so the header clears the status bar and camera notch on every device.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import the active theme palette hook for text and icon colors.
import { useTheme } from '../theme/useTheme';
import { TYPE } from '../theme/typography';

// Import boolean dark-mode hook to select the subtle bottom border hairline alpha color.
import { useIsDarkTheme } from '../../state/themeMode';

// Import global UI state store to dismiss any open bottom ActionSheet when opening the sidebar.
import { useUIState } from '../../state/uiState';

// Import imperative sidebar drawer controller helpers for zero-latency drawer reveal on menu tap.
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from './sidebarDrawerController';

// Import context hook that reports whether parent `Screen` already applied left/right safe-area insets.
import { useScreenSideInsetsHandled } from './Screen';

// Import responsive viewport metrics (`availableWidth`, `isShort`) to compact padding on narrow or short phones.
import { useResponsiveLayout } from '../layout/useResponsiveLayout';


// Keep the visible menu icon close to the app edge while preserving a large
// press target for reliable Android taps.
// Default width (56px) of the left/right side slots when no `rightActions` are present.
export const MENU_BTN_GUTTER = 56;

// Target visual distance (28px) from the left screen edge to the hamburger icon's left edge.
export const MENU_BUTTON_VISUAL_LEFT = 28;

// Standard horizontal outer padding (16px) applied to the header container on normal-width phones.
const HEADER_HORIZONTAL_PADDING = 16;

// Quotes has the widest action group (two 32px buttons + a 10px gap). Keeping
// mirrored 88px slots keeps the title centered. Narrow usable windows compact
// both slots to 76px, which still accommodates this complete action group.
export const HEADER_ACTION_SLOT_WIDTH = 88;

// Compact side-slot width (56px) used when the screen has no right-hand action buttons.
export const HEADER_COMPACT_SLOT_WIDTH = MENU_BTN_GUTTER;

// Inner left padding (12px) added inside `leftGutter` so `16px + 12px = 28px` (`MENU_BUTTON_VISUAL_LEFT`).
const MENU_BUTTON_LEFT_INSET = MENU_BUTTON_VISUAL_LEFT - HEADER_HORIZONTAL_PADDING;

// Generous invisible touch expansion around the hamburger button so edge taps register reliably.
const MENU_BUTTON_HIT_SLOP = { top: 8, bottom: 8, left: 16, right: 8 } as const;

// The empty space between the header's outer edges and its row of content (menu button, title,
// action buttons), in pixels.
export type AppHeaderContentInsets = Readonly<{
  top: number;
  bottom: number;
  left: number;
  right: number;
}>;

/**
 * Works out the padding around the header's content row.
 *
 * `AppHeader` uses these numbers for its own layout. A screen can use the same numbers to draw a
 * layer exactly on top of that row (the Quotes search bar does this), so the two never drift apart.
 *
 * @param paddingBottom Space under the row (the same value given to `AppHeader`, 12 by default).
 * @param extraTopPad Extra space above the row (the same value given to `AppHeader`, 0 by default).
 */
export function useAppHeaderContentInsets(paddingBottom = 12, extraTopPad = 0): AppHeaderContentInsets {
  // Hardware safe-area insets (top status bar/notch, left/right landscape cutouts).
  const insets = useSafeAreaInsets();

  // True when a parent `Screen` already added the left/right safe-area insets.
  const sideInsetsHandled = useScreenSideInsetsHandled();

  // Usable viewport width and whether the screen height is short.
  const { availableWidth, isShort } = useResponsiveLayout();

  // Tighter 12px horizontal padding on very narrow viewports (<360px wide); 16px on standard screens.
  const horizontalPadding = availableWidth < 360 ? 12 : HEADER_HORIZONTAL_PADDING;

  return {
    // Safe-area top inset + breathing room (4px on short screens, 6px otherwise) + caller offset.
    top: Math.max(insets.top, 0) + (isShort ? 4 : 6) + extraTopPad,

    // Bottom padding is capped at 8px on short screens to save vertical space.
    bottom: isShort ? Math.min(paddingBottom, 8) : paddingBottom,

    // Side padding, plus the side safe-area inset when `Screen` has not already added it.
    left: horizontalPadding + (sideInsetsHandled ? 0 : Math.max(insets.left, 0)),
    right: horizontalPadding + (sideInsetsHandled ? 0 : Math.max(insets.right, 0)),
  };
}

// Props accepted by the shared `AppHeader` component.
interface AppHeaderProps {
  /** Main title string shown centered in the header */
  title: string;

  /** Optional title color (the iOS Trade screen shows its live profit/loss here in red or blue) */
  titleColor?: string;

  /** Optional right-side action buttons (icons, badges, etc.) */
  rightActions?: ReactNode;

  /**
   * Optional width of both side slots, for a screen whose right-side buttons need more room than
   * the default (the iOS History screen shows the date filter). Both slots get the same width, so the
   * title stays centered. Only used together with `rightActions`.
   */
  sideSlotWidth?: number;

  /** Extra bottom padding if content starts immediately below (default 12) */
  paddingBottom?: number;

  /** Style overrides for the outer container */
  style?: ViewStyle;

  /** Hide the bottom border hairline */
  noBorder?: boolean;

  /** Extra top padding on top of safe area (fine-tuning per screen) */
  extraTopPad?: number;
}

/**
 * Use this in every tab screen's `ListHeaderComponent` or at the top of the view
 * INSTEAD of an inline `<View style={{ height: 48 ... }}>`.
 */
export function AppHeader({
  // Screen title displayed in the center of the header bar.
  title,

  // Optional color for the title; the theme text color is used when it is not given.
  titleColor,

  // Optional right-hand action buttons or badges.
  rightActions,

  // Optional wider side slots for a screen with more right-hand buttons than usual.
  sideSlotWidth,

  // Default bottom spacing below the header row (12px unless overridden).
  paddingBottom = 12,

  // Optional style overrides for the outer header container.
  style,

  // When `true`, omits the bottom hairline divider (e.g. when a sub-toolbar sits directly below).
  noBorder = false,

  // Optional additional top spacing added above the safe-area top inset.
  extraTopPad = 0,
}: AppHeaderProps) {
  // Read the active color palette (used for title text and hamburger icon tint).
  const T = useTheme();

  // Check whether dark theme is active to pick the subtle bottom divider color.
  const isDark = useIsDarkTheme();

  // Padding around the content row: clears the status bar / notch at the top and adds the edge
  // padding (plus safe-area insets not already handled by `Screen`) at the sides.
  const contentInsets = useAppHeaderContentInsets(paddingBottom, extraTopPad);

  // Read current usable viewport width (narrow phones get smaller side slots).
  const { availableWidth } = useResponsiveLayout();

  // Select the `hideActionSheet` action from global UI state so opening the drawer closes any open sheet.
  const hideActionSheet = useUIState((s) => s.hideActionSheet);

  // Memoized handler invoked when the user taps the left hamburger menu button.
  const handleOpenSidebar = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  // Use 76px side slots when `rightActions` exist on narrow screens (<360px), or 88px on standard screens,
  // shrinking smoothly with `minWidth` + `flexShrink: 1` on ultra-narrow viewports so the title always stays legible.
  const actionSlotWidth = sideSlotWidth ?? (rightActions && availableWidth < 360 ? 76 : HEADER_ACTION_SLOT_WIDTH);
  const responsiveActionSlotWidth =
    sideSlotWidth ??
    (availableWidth > 0 ? Math.min(actionSlotWidth, Math.max(44, Math.floor(availableWidth * 0.24))) : actionSlotWidth);

  // Pick the matching base width style for both left and right slots so the center title stays balanced.
  const sideSlotStyle = rightActions
    ? styles.sideSlotWithActions
    : styles.sideSlotCompact;

  // Render the horizontal 3-column header bar: [Left Hamburger Gutter] [Centered Title] [Right Action Slot].
  return (
    <View
      style={[
        // Base horizontal row layout and minimum height.
        styles.container,
        {
          // Dynamic top padding clearing the device status bar / notch.
          paddingTop: contentInsets.top,

          // Bottom padding (capped at 8px on short screens to save vertical space).
          paddingBottom: contentInsets.bottom,

          // Left horizontal padding plus left safe-area inset if not already handled by `Screen`.
          paddingLeft: contentInsets.left,

          // Right horizontal padding plus right safe-area inset if not already handled by `Screen`.
          paddingRight: contentInsets.right,

          // Subtle translucent white (dark mode) or black (light mode) bottom border color.
          borderBottomColor: isDark
            ? 'rgba(255,255,255,0.06)'
            : 'rgba(0,0,0,0.06)',

          // Render a 1-physical-pixel hairline divider unless `noBorder` is true.
          borderBottomWidth: noBorder ? 0 : StyleSheet.hairlineWidth,
        },

        // Apply any caller-provided container style overrides last.
        style,
      ]}
    >
      {/* Left gutter — mirrored width keeps title centered; inner compact button prevents wide Android focus/ripple box */}
      <View
        style={[
          styles.leftGutter,
          sideSlotStyle,
          rightActions ? { width: responsiveActionSlotWidth, minWidth: 44, flexShrink: 1 } : null,
        ]}
      >
        {/* UIKit must finish the opening tap before the drawer takes touch ownership. */}
        <Pressable
          style={styles.menuButton}
          onPress={handleOpenSidebar}
          activateOnTouchStart={Platform.OS !== 'ios'}
          hitSlop={MENU_BUTTON_HIT_SLOP}
          latencyLabel="appHeader.menu"
          unstable_pressDelay={0}
          focusable={false}
          android_ripple={null}
        >
          {/* Render the 3-line staggered vector hamburger icon tinted with the theme text color */}
          <AppMenuIcon color={T.text} />
        </Pressable>
      </View>

      {/* Centered title */}
      <Text

        // Apply centered typography and the title color (theme text color unless one is given).
        style={[styles.title, { color: titleColor ?? T.text }]}

        // Allow wrapping up to 2 lines for longer localized or multi-word screen titles.
        numberOfLines={2}

        // Automatically shrink font size if the title still overflows the center column.
        adjustsFontSizeToFit

        // Do not shrink below 72% of the base 18px font size (~13px).
        minimumFontScale={0.72}

        // Cap OS accessibility font scaling at 1.8x so the header remains usable at large text settings.
        maxFontSizeMultiplier={1.8}
      >
        {title}
      </Text>

      {/* Right slot — same width as left gutter for perfect centering */}
      <View
        style={[
          styles.rightSlot,
          sideSlotStyle,
          rightActions ? { width: responsiveActionSlotWidth, minWidth: 44, flexShrink: 1 } : null,
        ]}
      >
        {/* Render optional right-hand action buttons/icons or nothing if omitted */}
        {rightActions ?? null}
      </View>
    </View>
  );
}

// Static styles for the 3-slot header layout.
const styles = StyleSheet.create({
  // Outer horizontal row container for the header bar.
  container: {
    // Lay out left gutter, center title, and right action slot in a horizontal row.
    flexDirection: 'row',

    // Vertically center all three slots.
    alignItems: 'center',

    // Guarantee at least 40px of content height below the top safe-area padding.
    minHeight: 40,

    // Default 16px horizontal padding (overridden dynamically when narrow or with safe-area insets).
    paddingHorizontal: HEADER_HORIZONTAL_PADDING,

    // No background — inherits from Screen/parent so theme transitions work
  },

  // Left hamburger button touch container.
  leftGutter: {
    // Minimum 44pt touch target height and width for accessibility and reliable thumb taps.
    minHeight: 44,
    minWidth: 44,

    // Allow mirrored shrinking down to `minWidth` on ultra-narrow viewports instead of squeezing the center title.
    flexShrink: 1,

    // Align the hamburger icon toward the left edge of the slot.
    alignItems: 'flex-start',

    // Vertically center the hamburger icon within the 44px touch target.
    justifyContent: 'center',

    // Inset the icon 12px from the container padding so it sits at 28px from the screen edge.
    paddingLeft: MENU_BUTTON_LEFT_INSET,
  },

  // Compact rounded press target for the hamburger icon inside `leftGutter`.
  menuButton: {
    minHeight: 44,
    minWidth: 44,
    borderRadius: 22,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },

  // Centered screen title typography and flex rules (global platform-calibrated navigation header).
  title: {
    // Expand to fill all horizontal space between the mirrored left and right slots.
    flex: 1,

    // Allow shrinking so long titles wrap or scale down instead of pushing out the right slot.
    flexShrink: 1,

    // Required in Flexbox so text truncation/wrapping works inside a flex row item.
    minWidth: 0,

    // Global platform-calibrated screen title (iOS 17pt SF Pro Semibold / Android 18sp Roboto Medium).
    ...TYPE.screenTitle,

    // Horizontally center the title text within the middle column.
    textAlign: 'center',
  },

  // Right-side action buttons container.
  rightSlot: {
    // Minimum 44pt/44dp touch target height and width matching leftGutter so action icons never clip vertically.
    minHeight: 44,
    minWidth: 44,

    // Allow mirrored shrinking down to `minWidth` on ultra-narrow viewports instead of squeezing the center title.
    flexShrink: 1,

    // Arrange multiple action icons horizontally.
    flexDirection: 'row',

    // Vertically center action icons.
    alignItems: 'center',

    // Flush action icons to the right edge of the header.
    justifyContent: 'flex-end',
  },

  // 88px slot width applied to both left and right slots when `rightActions` are provided (shrinkable to 44dp minWidth).
  sideSlotWithActions: {
    width: HEADER_ACTION_SLOT_WIDTH,
    minWidth: 44,
    flexShrink: 1,
  },

  // 56px slot width applied to both left and right slots when no `rightActions` are provided (shrinkable to 44dp minWidth).
  sideSlotCompact: {
    width: HEADER_COMPACT_SLOT_WIDTH,
    minWidth: 44,
    flexShrink: 1,
  },
});
