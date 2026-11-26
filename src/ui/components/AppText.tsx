// =============================================================================
// FILE: src/ui/components/AppText.tsx
//
// Global theme- and typography-aware `<Text>` primitive consuming `TYPE` from
// `src/ui/theme/typography.ts` so screens and components render consistent,
// platform-calibrated font sizes, weights, line heights, tracking, and Android
// optical vertical metrics (`includeFontPadding: false`) across iOS & Android.
// =============================================================================

import React from 'react';
import { Text, type TextProps } from 'react-native';
import { useTheme } from '../theme/useTheme';
import {
  MAX_FONT_SIZE_MULTIPLIER,
  TABULAR_NUMS,
  TYPE,
  type TypographyVariant,
} from '../theme/typography';

export type AppTextTone = 'primary' | 'sub' | 'muted' | 'dimmed' | 'accent' | 'profit' | 'loss';

export interface AppTextProps extends TextProps {
  /** Semantic global typography preset (defaults to `'body'`). */
  variant?: TypographyVariant;
  /** Optional theme-bound text color tone (defaults to `'primary'`). */
  tone?: AppTextTone;
  /** Explicit color override when a screen needs a bespoke tint. */
  color?: string;
  /** Forces tabular lining numerals (`tabular-nums`) for dynamic numeric strings. */
  tabular?: boolean;
}

const DEFAULT_MULTIPLIER_BY_VARIANT: Partial<Record<TypographyVariant, number>> = {
  displayLg: MAX_FONT_SIZE_MULTIPLIER.tabular,
  display: MAX_FONT_SIZE_MULTIPLIER.tabular,
  hero: MAX_FONT_SIZE_MULTIPLIER.tabular,
  kpi: MAX_FONT_SIZE_MULTIPLIER.tabular,
  kpiCompact: MAX_FONT_SIZE_MULTIPLIER.tabular,
  screenTitle: MAX_FONT_SIZE_MULTIPLIER.heading,
  modalTitle: MAX_FONT_SIZE_MULTIPLIER.heading,
  sectionTitle: MAX_FONT_SIZE_MULTIPLIER.heading,
  button: MAX_FONT_SIZE_MULTIPLIER.button,
  buttonSm: MAX_FONT_SIZE_MULTIPLIER.button,
  buttonXs: MAX_FONT_SIZE_MULTIPLIER.button,
  badge: MAX_FONT_SIZE_MULTIPLIER.chrome,
  micro: MAX_FONT_SIZE_MULTIPLIER.chrome,
};

export function AppText({
  variant = 'body',
  tone = 'primary',
  color,
  tabular = false,
  maxFontSizeMultiplier,
  style,
  ...rest
}: AppTextProps) {
  const T = useTheme();

  const resolvedColor =
    color
    ?? (tone === 'sub'
      ? T.textSub
      : tone === 'muted'
        ? T.textMuted
        : tone === 'dimmed'
          ? T.textDimmed
          : tone === 'accent'
            ? T.accent
            : tone === 'profit'
              ? T.trading.profit
              : tone === 'loss'
                ? T.trading.loss
                : T.text);

  const resolvedMultiplier =
    maxFontSizeMultiplier
    ?? DEFAULT_MULTIPLIER_BY_VARIANT[variant]
    ?? MAX_FONT_SIZE_MULTIPLIER.body;

  return (
    <Text
      maxFontSizeMultiplier={resolvedMultiplier}
      style={[
        TYPE[variant],
        { color: resolvedColor },
        tabular ? { fontVariant: TABULAR_NUMS } : null,
        style,
      ]}
      {...rest}
    />
  );
}
