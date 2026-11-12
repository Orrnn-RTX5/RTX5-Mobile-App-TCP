// =============================================================================
// FILE: ChartPreferencesScreen.tsx
//
// What this file does:
// Gives the chart settings screen a second name. The Chart Preferences page (route file
// app/chart/preferences.tsx) imports ChartPreferencesScreen from here, and it is the same
// component as ChartSettingsScreen. All the real code lives in ChartSettingsScreen.tsx.
// =============================================================================

// Re-export the settings screen under the name "ChartPreferencesScreen".
export { ChartSettingsScreen as ChartPreferencesScreen } from './ChartSettingsScreen';
