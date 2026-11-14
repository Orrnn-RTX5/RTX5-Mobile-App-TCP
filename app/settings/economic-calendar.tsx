// =============================================================================
// FILE: app/settings/economic-calendar.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/economic-calendar" ("Economic
// Calendar"), which displays upcoming global macroeconomic news events, market
// impact badges, live countdown timers, date tabs, and currency/impact filters.
//
// Why it is structured this way:
// Keeping this route file minimal and delegating all state, filters, and UI
// rendering to EconomicCalendarScreen in "src/features/settings/" allows both
// direct navigation to "/settings/economic-calendar" and the pre-warmed root
// sidebar layer to share one single implementation without duplicating code.
// =============================================================================

// Import the main EconomicCalendarScreen UI component from the settings features folder.
import { EconomicCalendarScreen } from '../../src/features/settings/EconomicCalendarScreen';

// Default route component rendered by Expo Router when navigating to "/settings/economic-calendar".
export default function EconomicCalendarRoute() {
  // Render and return the shared EconomicCalendarScreen component.
  return <EconomicCalendarScreen />;
}
