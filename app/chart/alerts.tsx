// =============================================================================
// FILE: app/chart/alerts.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/alerts" (Price Alerts), where the
// user can set new server-saved price alerts (triggered when a symbol's live
// price moves above or below a target level) and view or delete active and
// triggered alerts.
//
// Why it is structured this way:
// Expo Router maps files inside "app/" directly to navigation URLs. Keeping
// this route file minimal and delegating all form state, alert queries, and UI
// layout to PriceAlertsScreen in "src/features/chart/" separates routing from
// feature logic and lets the same screen also run inside hosted chart overlays.
// =============================================================================

// Import the PriceAlertsScreen UI component from the chart features folder.
import { PriceAlertsScreen } from '../../src/features/chart/PriceAlertsScreen';

// Export PriceAlertsScreen as the default route component so Expo Router displays it at "/chart/alerts".
export default PriceAlertsScreen;
