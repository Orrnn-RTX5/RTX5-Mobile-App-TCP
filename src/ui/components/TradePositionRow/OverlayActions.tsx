// =============================================================================
// FILE: src/ui/components/TradePositionRow/OverlayActions.tsx
//
// What this file does in the UI (in simple words):
// Renders the horizontal slide-out action drawer (`Animated.View`) that appears
// on the right side of an open position card when the user swipes the card left.
//
// Inside the 270px-wide drawer, it displays up to 6 circular 38x38px icon
// buttons inside non-overlapping 44x44px touch targets:
//   1. Close Position (`close` X icon in red `T.down`) — Immediately closes the
//      open position with a strict 10ms critical trade latency budget.
//   2. Modify Position (`create` pencil icon)          — Opens the Modify SL/TP
//      sheet for this position.
//   3. New Order Ticket (`add` plus icon)              — Opens the Order Ticket
//      screen pre-selected to this position's symbol.
//   4. Open Chart (`bar-chart` icon)                   — Switches the active
//      chart symbol and navigates directly to the Chart tab.
//   5. Bulk Operations (`layers` icon, optional)       — Opens the Bulk
//      Operations menu when `onBulk` is supplied.
//   6. Close Sell Positions (`arrow-down-circle-outline` icon, optional) —
//      Triggers the bulk Close Sell Positions flow when `onCloseSell` is supplied.
//
// Why every button fires on press release (`onPress`):
// The drawer sits underneath the row's horizontal pan gesture. Firing on finger
// release allows a reverse swipe (left-to-right to close the drawer) that begins
// on top of an icon button to cancel the tap instead of accidentally closing or
// modifying a live trade on the first touch frame.
// =============================================================================

// Low-latency pressable wrapper used for all 6 circular action buttons in the swipe drawer.
import { FastPressable as Pressable } from '../FastPressable';

// Standard React Native View container and platform detection for the circular icon badges.
import { memo } from 'react';
import { Animated as RNAnimated, Platform, View } from 'react-native';

// Vector icon pack used to render the Close, Modify, Add, Chart, Bulk, and Close Sell icons.
import Ionicons from '@expo/vector-icons/Ionicons';

// Reanimated view primitive that slides the drawer horizontally via `overlayStyle` (`translateX`).
import Animated from 'react-native-reanimated';

// TypeScript type for the active light/dark theme color token palette.
import type { ThemeColors } from '../../theme/useTheme';

// Strict 10ms latency budget constant used to monitor the Close Position button press.
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../../utils/actionLatency';

// Localization hook used to translate accessibility labels for screen readers.
import { useTranslation } from '../../../i18n/useTranslation';

// Co-located StyleSheet rules for the swipe drawer and circular action buttons.
import { tradePositionRowStyles as styles } from './styles';

// Props passed from `TradePositionRow` to render and control the swipe-to-reveal action drawer.
export type OverlayActionsProps = {
  // Active theme color palette for surface backgrounds, borders, and icon colors.
  T: ThemeColors;

  // True when Dark Mode is active; selects between `T.glass1` and `T.glass2` button fills.
  isDark: boolean;

  // Color of the 1px vertical divider line separating the drawer's left edge from the row card.
  dividerColor: string;

  // True for 320ms after any drawer button is tapped, disabling all buttons to block double-submits.
  overlayActionLocked: boolean;

  // Reanimated animated style carrying `{ transform: [{ translateX }] }` to slide the drawer in/out.
  overlayStyle: any;

  // Callback invoked when the user taps the red "X" button to immediately close the position.
  onClose: () => void;

  // Callback invoked when the user taps the pencil button to modify Stop Loss / Take Profit.
  onModify: () => void;

  // Callback invoked when the user taps the "+" button to open a new Order Ticket for this symbol.
  onOrderTicket: () => void;

  // Callback invoked when the user taps the bar-chart button to view this symbol on the Chart tab.
  onOpenChart: () => void;

  // Optional callback invoked when the user taps the layers button to open Bulk Operations.
  onBulk?: () => void;

  // Optional callback invoked when the user taps the down-arrow circle button to Close Sell Positions.
  onCloseSell?: () => void;

  // True when no open Sell positions exist so the Close Sell Positions button stays disabled.
  closeSellDisabled?: boolean;

  // When true (legacy Android < 103), renders RN core Animated.View instead of Reanimated Animated.View (`RTX5-MOBILE-3W`).
  useRnAnimated?: boolean;
};

// Renders the animated right-hand swipe drawer containing up to 6 circular trade action buttons.
// Memoized so high-frequency live quote ticks on the parent row do not re-reconcile 19 drawer views.
export const OverlayActions = memo(function OverlayActions({
  T,
  isDark,
  dividerColor,
  overlayActionLocked,
  overlayStyle,
  onClose,
  onModify,
  onOrderTicket,
  onOpenChart,
  onBulk,
  onCloseSell,
  closeSellDisabled = false,
  useRnAnimated = false,
}: OverlayActionsProps) {
  // Retrieve the `t` translation helper for localized accessibility labels.
  const { t } = useTranslation();

  const DrawerContainer = useRnAnimated ? RNAnimated.View : Animated.View;

  return (
    // Animated horizontal drawer container anchored to the right edge of the position card (`zIndex: 100`).
    <DrawerContainer
      style={[
        // Fixed 270px width, absolute right-edge positioning, and horizontal row layout.
        styles.overlayMenu,

        // Dynamic `translateX` transform driven by the user's horizontal swipe gesture.
        overlayStyle,

        // Theme-aware glass surface fill, left divider border color, and top stacking order.
        { backgroundColor: T.glass2, borderLeftColor: dividerColor, zIndex: 100 },
      ]}
    >
      {/*
        Close (and every other overlay action) must fire on press RELEASE, never
        on touch-down. The overlay lives under the row's swipe gesture: a
        swipe-back (left-to-right) that happens to start on this button used to
        close the position instantly on the first touch frame, before the pan
        could claim the movement. Release-based onPress lets the pan activation
        cancel the press, so only a genuine stationary tap submits the close.
      */}
      {/* Button 1: Close Position immediately (red 'close' X icon). */}
      <Pressable
        hitSlop={0}
        disabled={overlayActionLocked}
        onPress={onClose}
        latencyLabel="tradeRow.closePosition.submit"
        latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
        unstable_pressDelay={Platform.OS === 'ios' ? 55 : 0}
        style={({ pressed }) => [
          // 44x44px touch target box.
          styles.actionBtnContainer,

          // Rounded 24px pressable boundary.
          styles.actionBtnPressable,

          // Dim to 55% opacity while an overlay action lock is active.
          overlayActionLocked && styles.actionBtnDisabled,

          // Slight opacity and 0.96 scale-down feedback while finger is pressing the button.
          pressed && styles.actionBtnPressed,
        ]}
      >
        {/* Visual 38x38px circular button badge with themed glass background and 1px border. */}
        <View style={[styles.actionBtn, { backgroundColor: isDark ? T.glass1 : T.glass2, borderColor: T.border }]}>
          {/* Red 'close' X icon indicating position closure. */}
          <Ionicons name="close" size={20} color={T.down} />
        </View>
      </Pressable>

      {/* Button 2: Modify Position SL/TP ('create' pencil icon). */}
      <Pressable
        hitSlop={0}
        disabled={overlayActionLocked}
        onPress={onModify}
        unstable_pressDelay={Platform.OS === 'ios' ? 55 : 0}
        style={({ pressed }) => [
          styles.actionBtnContainer,
          styles.actionBtnPressable,
          overlayActionLocked && styles.actionBtnDisabled,
          pressed && styles.actionBtnPressed,
        ]}
      >
        {/* Visual 38x38px circular button badge for Modify Position. */}
        <View style={[styles.actionBtn, { backgroundColor: isDark ? T.glass1 : T.glass2, borderColor: T.border }]}>
          {/* Pencil icon in primary theme text color. */}
          <Ionicons name="create" size={20} color={T.text} />
        </View>
      </Pressable>

      {/* Button 3: Open New Order Ticket for this symbol ('add' plus icon). */}
      <Pressable
        hitSlop={0}
        disabled={overlayActionLocked}
        onPress={onOrderTicket}
        unstable_pressDelay={Platform.OS === 'ios' ? 55 : 0}
        style={({ pressed }) => [
          styles.actionBtnContainer,
          styles.actionBtnPressable,
          overlayActionLocked && styles.actionBtnDisabled,
          pressed && styles.actionBtnPressed,
        ]}
      >
        {/* Visual 38x38px circular button badge for New Order Ticket. */}
        <View style={[styles.actionBtn, { backgroundColor: isDark ? T.glass1 : T.glass2, borderColor: T.border }]}>
          {/* Plus icon in primary theme text color. */}
          <Ionicons name="add" size={20} color={T.text} />
        </View>
      </Pressable>

      {/* Button 4: Open Chart for this symbol ('bar-chart' icon). */}
      <Pressable
        hitSlop={0}
        disabled={overlayActionLocked}
        onPress={onOpenChart}
        unstable_pressDelay={Platform.OS === 'ios' ? 55 : 0}
        style={({ pressed }) => [
          styles.actionBtnContainer,
          styles.actionBtnPressable,
          overlayActionLocked && styles.actionBtnDisabled,
          pressed && styles.actionBtnPressed,
        ]}
      >
        {/* Visual 38x38px circular button badge for Open Chart. */}
        <View style={[styles.actionBtn, { backgroundColor: isDark ? T.glass1 : T.glass2, borderColor: T.border }]}>
          {/* Bar-chart icon in primary theme text color. */}
          <Ionicons name="bar-chart" size={20} color={T.text} />
        </View>
      </Pressable>

      {/* Button 5 (Optional): Open Bulk Operations sheet ('layers' icon) when `onBulk` is provided. */}
      {onBulk && (
        <Pressable
          hitSlop={0}
          disabled={overlayActionLocked}
          onPress={onBulk}
          unstable_pressDelay={Platform.OS === 'ios' ? 55 : 0}
          style={({ pressed }) => [
            styles.actionBtnContainer,
            styles.actionBtnPressable,
            overlayActionLocked && styles.actionBtnDisabled,
            pressed && styles.actionBtnPressed,
          ]}
        >
          {/* Visual 38x38px circular button badge for Bulk Operations. */}
          <View style={[styles.actionBtn, { backgroundColor: isDark ? T.glass1 : T.glass2, borderColor: T.border }]}>
            {/* Stacked layers icon in primary theme text color. */}
            <Ionicons name="layers" size={20} color={T.text} />
          </View>
        </Pressable>
      )}

      {/* Button 6 (Optional): Close Sell Positions ('arrow-down-circle-outline' icon) when `onCloseSell` is provided. */}
      {onCloseSell && (
        <Pressable
          hitSlop={0}
          disabled={overlayActionLocked || closeSellDisabled}
          onPress={onCloseSell}
          accessibilityRole="button"
          accessibilityLabel={t('Close Sell Positions')}
          accessibilityState={{ disabled: overlayActionLocked || closeSellDisabled }}
          unstable_pressDelay={Platform.OS === 'ios' ? 55 : 0}
          style={({ pressed }) => [
            styles.actionBtnContainer,
            styles.actionBtnPressable,
            (overlayActionLocked || closeSellDisabled) && styles.actionBtnDisabled,
            pressed && styles.actionBtnPressed,
          ]}
        >
          {/* Visual 38x38px circular button badge for Close Sell Positions. */}
          <View style={[styles.actionBtn, { backgroundColor: isDark ? T.glass1 : T.glass2, borderColor: T.border }]}>
            {/* Down-arrow circle icon in primary theme text color (muted when disabled). */}
            <Ionicons name="arrow-down-circle-outline" size={20} color={closeSellDisabled ? T.textMuted : T.text} />
          </View>
        </Pressable>
      )}
    </DrawerContainer>
  );
});
