// =============================================================================
// FILE: src/features/trade/oneClickDialogTheme.ts
//
// What this file does in the UI (in simple words):
// Computes the unified Light Mode (`GLight`) and Dark Mode (`GDark`) surface,
// border, typography, and button colors shared by both One-Click Trading
// confirmation popups:
//   1. Enable One-Click Trading confirmation (`tone: 'warning'`)
//   2. Disable One-Click Trading confirmation (`tone: 'neutral'`)
//
// Because these tokens derive directly from the app's in-app theme palette
// (`isDark`), both popups always match the active Light or Dark app theme on
// Android, iOS, and Web—never falling back to an un-themed OS alert dialog.
// =============================================================================

import { GDark, GLight } from '../../ui/theme/glass';

export type OneClickDialogTone = 'warning' | 'neutral';

export type OneClickDialogPalette = Readonly<{
  backdrop: string;
  cardBg: string;
  cardBorder: string;
  titleColor: string;
  messageColor: string;
  secondaryBg: string;
  secondaryPressedBg: string;
  secondaryText: string;
  primaryBg: string;
  primaryPressedBg: string;
  primaryText: string;
  shadowColor: string;
  shadowOpacity: number;
}>;

export function getOneClickDialogPalette(
  isDark: boolean,
  _tone: OneClickDialogTone,
): OneClickDialogPalette {
  const T = isDark ? GDark : GLight;

  return {
    backdrop: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(15, 23, 42, 0.48)',
    cardBg: T.glass2,
    cardBorder: isDark ? GDark.borderHi : GLight.border,
    titleColor: T.text,
    messageColor: isDark ? 'rgba(235, 235, 245, 0.74)' : '#475569',
    secondaryBg: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
    secondaryPressedBg: isDark ? 'rgba(255, 255, 255, 0.14)' : '#E2E8F0',
    secondaryText: isDark ? '#F1F5F9' : '#0F172A',
    primaryBg: T.trading.buy.primary,
    primaryPressedBg: T.trading.buy.active,
    primaryText: '#FFFFFF',
    shadowColor: isDark ? '#000000' : '#0F172A',
    shadowOpacity: isDark ? 0.36 : 0.10,
  };
}
