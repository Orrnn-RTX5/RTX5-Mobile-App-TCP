/**
 * Unified Dark & Light institutional color tokens for all Bar Replay surfaces,
 * toolbars, ActionSheets, paper trading drawer, and dialogs.
 *
 * Derived directly from the application's core `GDark` (`#121212` / `#1E1E1E`)
 * and `GLight` (`#FFFFFF` / `#F2F4F8` / `#F2F6FC`) design tokens in
 * `src/ui/theme/glass.ts` so every Bar Replay panel blends seamlessly with the
 * live Chart, Trade, Settings, and native ActionSheet chrome.
 */

import { GDark, GLight } from '../../ui/theme/glass';

export interface ReplayPalette {
  isDark: boolean;
  /** Primary docked bottom bar surface (matches Chart / root app canvas). */
  dockBg: string;
  /** Replay transport toolbar surface (matches Chart / root app canvas). */
  toolbarBg: string;
  /** ActionSheets and centered dialogs surface (matches `ActionSheet` `T.glass2`). */
  sheetBg: string;
  /** Elevated cards and form containers sitting on `dockBg`. */
  cardBg: string;
  /** Recessed info/summary surface sitting inside `sheetBg` dialogs. */
  modalCardBg: string;
  /** Subtle neutral control pills (speed, interval, +/- steppers, icon buttons). */
  controlBg: string;
  /** Pressed state for neutral controls and list rows. */
  controlPressed: string;
  /** Recessed input background inside forms and dialogs. */
  inputBg: string;
  /** Structural 1px borders around cards, dialogs, and inputs. */
  border: string;
  /** Hairline dividers between sections and rows. */
  borderSubtle: string;
  /** Stronger border for focused inputs and active elements. */
  borderStrong: string;
  /** Sheet drag handle pill color. */
  handleColor: string;
  /** Centered modal dialog scrim. */
  backdrop: string;
  /** Soft bottom ActionSheet scrim (matches app `ActionSheet`). */
  sheetBackdrop: string;
  /** High-contrast primary typography. */
  textPrimary: string;
  /** Secondary body and description typography. */
  textSecondary: string;
  /** Muted captions, kickers, and timestamps. */
  textMuted: string;
  /** RTX5 brand accent blue (`#347DFF` dark / `#2563EB` light). */
  accent: string;
  /** Soft tinted accent fill for selected option rows and badges. */
  accentSoft: string;
  /** Subtle accent border for selected chips/rows. */
  accentBorder: string;
  /** Institutional Buy button fill & pressed shade. */
  buy: string;
  buyPressed: string;
  /** Institutional Sell button fill & pressed shade. */
  sell: string;
  sellPressed: string;
  /** Positive P&L / Take Profit semantic tones (matches app `trading.profit`). */
  profit: string;
  profitSoft: string;
  /** Negative P&L / Stop Loss / Destructive semantic tones. */
  loss: string;
  lossSoft: string;
  /** Warning / Pending semantic tones. */
  warning: string;
  warningSoft: string;
  /** Inactive Switch track tint. */
  switchTrackOff: string;
}

export const REPLAY_DARK_PALETTE: Readonly<ReplayPalette> = Object.freeze({
  isDark: true,
  dockBg: GDark.bg,
  toolbarBg: GDark.bg,
  sheetBg: GDark.glass2,
  cardBg: GDark.bgSecondary,
  modalCardBg: '#262626',
  controlBg: GDark.glass3,
  controlPressed: 'rgba(255, 255, 255, 0.13)',
  inputBg: GDark.bg,
  border: GDark.border,
  borderSubtle: GDark.borderSubtle,
  borderStrong: GDark.borderHi,
  handleColor: 'rgba(255, 255, 255, 0.22)',
  backdrop: 'rgba(0, 0, 0, 0.46)',
  sheetBackdrop: 'rgba(0, 0, 0, 0.28)',
  textPrimary: GDark.text,
  textSecondary: GDark.textSub,
  textMuted: GDark.textMuted,
  accent: GDark.accent,
  accentSoft: 'rgba(52, 125, 255, 0.14)',
  accentBorder: 'rgba(52, 125, 255, 0.34)',
  buy: GDark.trading.buy.primary,
  buyPressed: GDark.trading.buy.active,
  sell: GDark.trading.sell.primary,
  sellPressed: GDark.trading.sell.active,
  profit: GDark.trading.profit,
  profitSoft: GDark.upGlow,
  loss: GDark.trading.loss,
  lossSoft: GDark.downGlow,
  warning: '#F59E0B',
  warningSoft: 'rgba(245, 158, 11, 0.14)',
  switchTrackOff: 'rgba(255, 255, 255, 0.20)',
});

export const REPLAY_LIGHT_PALETTE: Readonly<ReplayPalette> = Object.freeze({
  isDark: false,
  dockBg: GLight.bgSecondary,
  toolbarBg: GLight.bgSecondary,
  sheetBg: GLight.glass2,
  cardBg: GLight.bg,
  modalCardBg: GLight.glass1,
  controlBg: GLight.glass1,
  controlPressed: GLight.border,
  inputBg: GLight.glass1,
  border: GLight.border,
  borderSubtle: GLight.borderSubtle,
  borderStrong: GLight.borderMedium,
  handleColor: GLight.borderMedium,
  backdrop: 'rgba(0, 0, 0, 0.30)',
  sheetBackdrop: 'rgba(0, 0, 0, 0.12)',
  textPrimary: GLight.text,
  textSecondary: GLight.textSub,
  textMuted: GLight.textMuted,
  accent: GLight.trading.buy.primary,
  accentSoft: 'rgba(37, 99, 235, 0.10)',
  accentBorder: 'rgba(37, 99, 235, 0.28)',
  buy: GLight.trading.buy.primary,
  buyPressed: GLight.trading.buy.hover,
  sell: GLight.trading.sell.primary,
  sellPressed: GLight.trading.sell.hover,
  profit: GLight.trading.profit,
  profitSoft: GLight.upGlow,
  loss: GLight.trading.loss,
  lossSoft: GLight.downGlow,
  warning: '#D97706',
  warningSoft: 'rgba(217, 119, 6, 0.12)',
  switchTrackOff: GLight.borderMedium,
});

export function getReplayPalette(isDark: boolean): Readonly<ReplayPalette> {
  return isDark ? REPLAY_DARK_PALETTE : REPLAY_LIGHT_PALETTE;
}
