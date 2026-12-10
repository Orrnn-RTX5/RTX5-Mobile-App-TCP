// =============================================================================
// FILE: app/quotes/properties.tsx
//
// Expo Router screen for "/quotes/properties" (Symbol Properties / Contract
// Specification), opened when a user selects "Properties" on a symbol in Quotes
// or from Quote Details.
// =============================================================================

import { router, useLocalSearchParams } from 'expo-router';
import { Platform } from 'react-native';

import { QuoteInfoLaunchShell } from '../../src/features/quotes/QuoteInfoLaunchShell';
import {
  beginQuoteInfoBackCover,
  scheduleQuoteInfoBackCoverRemoval,
} from '../../src/features/quotes/quoteInfoLaunchController';
import {
  SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
  loadSymbolPropertiesScreenRoute,
} from '../../src/features/quotes/quotesRoutePreloads';
import { DeferredRouteModule } from '../../src/ui/components/DeferredRouteMount';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../src/utils/navigation';

export default function PropertiesRoute() {
  const { symbol } = useLocalSearchParams<{ symbol?: string }>();
  const resolvedSymbol = symbol || 'EURUSD';

  return (
    <DeferredRouteModule
      cacheKey={SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY}
      load={loadSymbolPropertiesScreenRoute}
      fallback={(
        <QuoteInfoLaunchShell
          active
          destination="properties"
          symbol={resolvedSymbol}
          backLatencyLabel="quoteInfo.route.properties.back"
          onBack={() => {
            if (Platform.OS === 'ios' || Platform.OS === 'android') {
              safeRouterBack(router, '/(tabs)/quotes');
              return;
            }
            const coverRevision = beginQuoteInfoBackCover('properties', resolvedSymbol);
            scheduleBackNavigationAfterVisualFrame(() => {
              safeRouterBack(router, '/(tabs)/quotes');
              scheduleQuoteInfoBackCoverRemoval(coverRevision);
            });
          }}
        />
      )}
    />
  );
}
