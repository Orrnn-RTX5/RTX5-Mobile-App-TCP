// =============================================================================
// FILE: src/config/indicatorAvailability.ts
//
// WHAT THIS FILE DOES
//   One ON/OFF switch for technical chart indicators, plus the locked banner
//   title and message shown to users while indicator backend support is offline.
//
// WHAT ARE TECHNICAL INDICATORS
//   Calculated overlays and sub-pane studies plotted on the chart (for example
//   Moving Average, Bollinger Bands, RSI, MACD, Alligator). All indicator UI,
//   registry metadata, and editor screens remain intact in the codebase so they
//   can be unlocked with a single flag flip once backend support ships.
//
// WHO USES IT
//   - src/features/chart/IndicatorsScreen.tsx locks indicator selection and
//     displays the locked banner and muted/locked rows.
//   - src/features/chart/IndicatorConfigScreen/IndicatorConfigScreen.tsx,
//     src/features/chart/IndicatorLevelScreen.tsx, and
//     src/features/chart/IndicatorLineStyleScreen.tsx defensively guard
//     deep-linked mutation handlers and display a compact locked banner.
// =============================================================================

// false = indicator backend functionality is not implemented yet; keep all
// indicator UI and configuration screens intact but non-mutable/locked.
export const INDICATORS_AVAILABLE = false;

// Headline shown in the locked banner on indicator screens while locked.
export const INDICATORS_LOCKED_TITLE = 'Indicators Coming Soon';

// Body copy shown in the locked banner explaining why indicators are locked.
export const INDICATORS_LOCKED_MESSAGE =
  'Indicator backend functionality is not available yet. Technical indicators will unlock once server support is live.';
