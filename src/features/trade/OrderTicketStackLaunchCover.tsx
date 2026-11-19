// =============================================================================
// FILE: src/features/trade/OrderTicketStackLaunchCover.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the same instant `OrderTicketLaunchShell` preview inside screens that
// sit ABOVE the bottom tab navigator in the root stack (such as Quote Details),
// where the tab-level `OrderTicketLaunchHost` would otherwise be hidden behind
// the current screen.
//
// HOW IT WORKS:
// Subscribes to `orderTicketLaunchController` and tracks `ownsLaunchRef` so a
// cover only appears for launches that began while its parent stack screen was
// focused, and stays visible seamlessly until the incoming Order Ticket route
// calls `hideOrderTicketLaunch()`.
// =============================================================================

import { useIsFocused } from '@react-navigation/native';
import { memo, useCallback, useRef, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { OrderTicketLaunchShell } from './OrderTicketLaunchShell';
import { orderTicketLaunchController } from './orderTicketLaunchController';

/**
 * Order-ticket handoff cover for a route stacked ABOVE the tab navigator.
 *
 * OrderTicketLaunchHost lives inside the tabs layout, so a root-stack route
 * such as Quote Details paints over it. A ticket opened from there had no
 * instant feedback: the press stayed frozen on the old screen until the heavy
 * interactive ticket had finished mounting inside the navigation commit.
 *
 * This renders the same lightweight ticket shell inside the calling route and
 * follows the same controller, so the open sequence matches Quotes > New Order
 * (shell paints first, the real route mounts behind it) and OrderTicketScreen
 * dismisses it through the hideOrderTicketLaunch() calls it already makes.
 */
export const OrderTicketStackLaunchCover = memo(function OrderTicketStackLaunchCover() {
  const isFocused = useIsFocused();
  const snapshot = useSyncExternalStore(
    orderTicketLaunchController.subscribe,
    orderTicketLaunchController.getSnapshot,
    orderTicketLaunchController.getSnapshot,
  );

  // Only a launch that started while this route was focused belongs to it.
  // Ownership then survives the blur caused by the ticket route itself, so the
  // cover stays under the incoming ticket until that ticket reports ready and
  // the old screen is never exposed for a frame in between.
  const ownsLaunchRef = useRef(false);
  if (!snapshot.visible) {
    ownsLaunchRef.current = false;
  } else if (isFocused) {
    ownsLaunchRef.current = true;
  }

  const handleBack = useCallback(() => {
    const current = orderTicketLaunchController.getSnapshot();

    // Before the route push starts, Back just cancels the handoff. Once it has
    // started, the real ticket takes over within frames and owns Back itself.
    if (!current.visible || current.navigationStarted) {
      return;
    }

    orderTicketLaunchController.hide(current.revision);
  }, []);

  if (!ownsLaunchRef.current) {
    return null;
  }

  return (
    <View style={styles.cover} testID="order-ticket-stack-launch-cover">
      <OrderTicketLaunchShell
        active
        symbol={snapshot.symbol}
        onBack={handleBack}
        backLatencyLabel="orderTicket.stackLaunch.back"
      />
    </View>
  );
});

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFillObject,

    // Above every layer of the calling route, including its receipt stack.
    elevation: 40,
    zIndex: 40,
  },
});
