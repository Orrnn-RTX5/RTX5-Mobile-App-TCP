// =============================================================================
// FILE: app/trade/order-ticket.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/order-ticket". Lazily loads the heavy
// Order Ticket screen (used to place new Market or Pending trades) while
// showing a lightweight instant preview shell (`OrderTicketLaunchShell`) so
// navigation feels immediate on tap.
// =============================================================================

import { router, useLocalSearchParams } from 'expo-router';
import { OrderTicketLaunchShell } from '../../src/features/trade/OrderTicketLaunchShell';
import {
  getOrderTicketOriginHref,
  hideOrderTicketLaunch,
  resolveOrderTicketOrigin,
} from '../../src/features/trade/orderTicketLaunchController';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from '../../src/features/trade/orderTicketScreenPreload';
import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';
import { safeRouterBack } from '../../src/utils/navigation';

// Lazily mounts the full order ticket while immediately displaying a lightweight launch shell.
export default function OrderTicketRoute() {
  // Read the requested trading symbol and where the user navigated from so Back returns safely.
  const { symbol, origin } = useLocalSearchParams<{ symbol?: string; origin?: string }>();
  const originHref = getOrderTicketOriginHref(resolveOrderTicketOrigin(origin));

  // Load the heavy order ticket module in the background; show the instant preview shell until ready.
  return (
    <DeferredRouteModule
      cacheKey={ORDER_TICKET_ROUTE_MODULE_CACHE_KEY}
      load={loadOrderTicketScreenRoute}
      fallback={(
        <OrderTicketLaunchShell
          symbol={symbol || 'EURUSD'}
          backLatencyLabel="orderTicket.route.preview.back"
          onBack={() => {
            hideOrderTicketLaunch();
            safeRouterBack(router, originHref);
          }}
        />
      )}
    />
  );
}
