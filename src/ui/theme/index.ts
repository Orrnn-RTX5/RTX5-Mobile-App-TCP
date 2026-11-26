// =============================================================================
// FILE: src/ui/theme/index.ts
//
// What this file does in the UI (in simple words):
// Re-exports shared UI layout scales (`spacing`, `radius`, `typography`) and
// named dark-theme color shortcuts (`colors`) from the core `glass.ts` design
// system so screens and reusable components (like `MetricRow`, `SectionHeader`,
// `TradeScreen`, `HistoryScreen`, and `Settings`) can build consistent React
// Native `StyleSheet` layouts.
// =============================================================================

import { GDark } from './glass';

// Named UI color aliases mapped from `GDark` for legacy components
export const colors = {
  background: GDark.bgRoot,         // Full-screen root canvas background (#121212)
  surface: GDark.bg,                // Primary screen or container surface fill (#121212)
  surfaceAlt: GDark.glass1,         // Elevated card, button, or input surface fill (#1E1E1E)
  border: GDark.border,             // Standard 1px structural border around cards and inputs
  text: GDark.text,                 // Primary high-contrast white text for titles and values
  textMuted: GDark.textMuted,       // Muted gray-white text for field labels and secondary info
  positive: GDark.trading.profit,   // Positive profit / upward movement text color (#4597FF)
  negative: GDark.trading.loss,     // Negative loss / downward movement text color (#EF4444)
  warning: '#f59e0b',               // Amber warning color for caution banners and margin alerts
  accent: GDark.accent,             // Primary interactive brand blue (#347DFF)
  divider: GDark.borderSubtle,      // Subtle hairline divider between list and table rows
};

// Numeric UI spacing scale (4px / 8-pt grid) for padding, margins, and flex gaps
export const spacing = {
  xs: 4,                            // 4px tight spacing for inline icon-text gaps and compact rows
  sm: 8,                            // 8px small spacing for compact card padding and control groups
  md: 12,                           // 12px medium horizontal/vertical padding (MetricRow, SectionHeader, Trade rows)
  lg: 16,                           // 16px standard screen-edge horizontal padding and section gaps
  xl: 24,                           // 24px wide spacing for outer modal margins and major layout blocks
};

// UI border radius scale for rounding corners on badges, cards, inputs, and dialogs
export const radius = {
  sm: GDark.radius.small,           // 3px tight corner radius for compact tags and small buttons
  md: GDark.radius.medium,          // 6px standard corner radius for cards, inputs, and action buttons
  lg: GDark.radius.large,           // 7px larger corner radius for modal dialogs and sheets
};

// Global typography design tokens and semantic presets (iOS & Android calibrated)
export {
  ACTIVE_TYPOGRAPHY_PLATFORM,
  FONT_FAMILY,
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TABULAR_NUMS,
  TEXT_METRICS,
  TYPE,
  createTypographySystem,
  type FontFamilyScale,
  type FontSizeToken,
  type FontWeightScale,
  type FontWeightToken,
  type LetterSpacingToken,
  type LineHeightToken,
  type TypographyPlatform,
  type TypographyVariant,
} from './typography';

// Numeric pixel font-size scale (`nano` through `displayLg`) for React Native `Text` components
export const typography = GDark.fontSize;
