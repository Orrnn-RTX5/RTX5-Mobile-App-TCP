// =============================================================================
// FILE: src/ui/components/PendingOrderEventBanner.tsx
// PURPOSE: Floating top-of-screen toast banner stack that surfaces real-time
//   pending order events (e.g., limit/stop order triggered, filled, cancelled,
//   or expired) for the currently authenticated broker account session.
// UI ROLE:
//   - Positioned absolutely just below the device status bar (`insets.top + 8`)
//     with high z-index/elevation so it overlays any active screen without
//     blocking touches outside the toast cards (`pointerEvents="box-none"`).
//   - Filters notifications by `session?.cacheNamespace` so events from a
//     previous account never bleed into a newly switched account.
//   - Tapping any banner card immediately dismisses that notification via
//     `dismissPendingOrderNotification(row.id)`.
// =============================================================================

// Import React Native `Text` and `View` primitives for the floating toast stack.
import { Platform, Text, View } from 'react-native';

// Import safe-area inset hook so the floating banner stack clears the status bar / notch.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import the pending-order notifications Zustand store selector and dismissal action.
import { usePendingOrderNotifications, dismissPendingOrderNotification } from '../../state/pendingOrderNotifications';

// Import the active broker query session hook to filter notifications to the current account namespace.
import { useActiveBrokerQuerySession } from '../../query/authenticatedQueryScope';

// Import the theme palette hook for glass background, accent border, and text colors.
import { useTheme } from '../theme/useTheme';

// Import `FastPressable` so tapping a notification banner dismisses it without delay.
import { FastPressable } from './FastPressable';

// Render a floating stack of tap-to-dismiss pending order alert banners at the top of the viewport.
export function PendingOrderEventBanner() {
  // Subscribe to the array of pending-order notification items in global state.
  const notifications = usePendingOrderNotifications(state => state.notifications);

  // Zero-cost Frame-0 fast-path: skip session, safe-area, and theme hooks when empty.
  if (notifications.length === 0) {
    return null;
  }

  return <PendingOrderEventBannerContent notifications={notifications} />;
}

function PendingOrderEventBannerContent({
  notifications,
}: {
  notifications: ReturnType<typeof usePendingOrderNotifications.getState>['notifications'];
}) {
  // Read the active authenticated broker/account query session.
  const session = useActiveBrokerQuerySession();

  // Read device safe-area insets to position the banner stack below the top notch/status bar.
  const insets = useSafeAreaInsets();

  // Keep only notifications belonging to the currently active broker account cache namespace.
  const current = notifications.filter(row => row.namespace === session?.cacheNamespace);

  // Subscribe to theme colors only when at least one banner is currently visible.
  const T = useTheme({ active: current.length > 0 });

  // Render nothing at all when there are no active notifications for this account.
  if (!current.length) return null;

  // Render an absolute-positioned top container (`box-none` so empty areas pass touches through) with a card per notification.
  return <View
    pointerEvents="box-none"
    style={{
      position: 'absolute',
      top: insets.top + 8,
      left: Platform.OS === 'ios' ? 12 + insets.left : 12,
      right: Platform.OS === 'ios' ? 12 + insets.right : 12,
      zIndex: 10000,
      elevation: 30,
      gap: 8,
    }}
  >
    {/* Map each active notification to a tappable glass alert card with an accent border */}
    {current.map(row => <FastPressable key={row.id} accessibilityRole="alert" accessibilityLabel={row.message}
      onPress={() => dismissPendingOrderNotification(row.id)}
      style={{
        width: '100%',
        maxWidth: 560,
        alignSelf: 'center',
        backgroundColor: T.glass2,
        padding: 14,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: T.accent,
      }}
    >
      {/* Notification message text */}
      <Text style={{ color: T.text }}>{row.message}</Text>
    </FastPressable>)}
  </View>;
}
