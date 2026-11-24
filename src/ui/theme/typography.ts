// =============================================================================
// FILE: src/ui/theme/typography.ts
//
// Global, platform-calibrated typography design system for RTX5 (iOS & Android).
//
// Design principles (Apple HIG SF Pro + Material Design 3 Roboto + Fintech UI):
// 1. Single Modular Integer Scale (`FONT_SIZE`):
//    Eliminates arbitrary/fractional sizes (`9.5`, `10.5`, `12.5`, `13.5`, etc.)
//    in favor of a crisp, rhythmic progression tailored for high-density trading
//    interfaces and readable mobile screens.
// 2. Disciplined, Platform-Calibrated Weight Hierarchy (`FONT_WEIGHT`):
//    - Avoids "bold wall" fatigue (zero `800`/`900` weights; `'700'` reserved
//      strictly for Hero KPI figures such as Balance, Floating P/L, and big pip
//      digits).
//    - Distinguishes iOS SF Pro Semibold (`'600'`) from Android Roboto Medium
//      (`'500'`) via `uiSemibold` for chrome, navigation headers, overlines, and
//      badges so Android never snaps secondary UI labels into heavy Bold (`700`)
//      on OEM static Roboto devices, while preserving true `'600'` emphasis on
//      primary financial anchors (symbols, live Bid/Ask prices, primary CTAs).
// 3. Institutional Financial Numerals (`TABULAR_NUMS`):
//    Applies `fontVariant: ['tabular-nums']` across all price, P/L, balance,
//    margin, lot volume, timestamp, and metric presets so live ticks never cause
//    horizontal layout jitter.
// 4. Android Optical Vertical Alignment (`TEXT_METRICS`):
//    Disables Android's extra vertical font padding (`includeFontPadding: false`)
//    paired with multi-script-safe line heights so badges, buttons, headers, and
//    trading rows align identically on iOS and Android across all 15 supported
//    languages (Latin, Cyrillic, Arabic, Devanagari, Bengali, CJK).
// =============================================================================

import type { TextStyle } from 'react-native';

export type TypographyPlatform = 'ios' | 'android' | 'web';

/**
 * Resolves the active platform safely in both React Native (iOS / Android / Web)
 * and pure Node test runners (where importing `react-native` directly throws).
 */
function detectTypographyPlatform(): TypographyPlatform {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } } | undefined;
    const os = rn?.Platform?.OS;
    if (os === 'ios' || os === 'android' || os === 'web') {
      return os;
    }
  } catch {
    // Plain Node environment (unit tests).
  }
  return 'ios';
}

export const ACTIVE_TYPOGRAPHY_PLATFORM: TypographyPlatform = detectTypographyPlatform();

/** Global integer font-size scale (pt on iOS, sp on Android). */
export const FONT_SIZE = {
  /** 9px — Strictly for ultra-tight embedded chart tile corner tags (e.g., 40px Buy/Sell tiles). */
  nano: 9,
  /** 10px — Micro labels, iOS UITabBar labels, compact chart/calendar badges. */
  micro: 10,
  /** 11px — Uppercase section eyebrows, status pills (`buy`/`sell`, `SL`/`TP`, `%`), ticket IDs. */
  xs: 11,
  /** 12px — Captions, timestamps, footnotes, metadata, Android tab labels, compact buttons. */
  sm: 12,
  /** 13px — Compact financial data (open/live prices, lot size, spread), subtitles, helper copy. */
  md: 13,
  /** 14px — Standard body text, form field labels, descriptions, sidebar menu items, secondary CTAs. */
  base: 14,
  /** 15px — Primary list titles (Settings rows, MetricRow, search inputs), emphasized copy. */
  lg: 15,
  /** 16px — Primary anchors: trading symbols, Bid/Ask prices, P/L, text inputs, primary CTA buttons. */
  xl: 16,
  /** 17px — iOS HIG navigation header titles (`AppHeader`, Stack), major section titles. */
  titleSm: 17,
  /** 18px — Android top app bar titles, elevated modal/card headers. */
  title: 18,
  /** 20px — Dialog/modal headlines, enterprise screen titles, secondary KPI values. */
  heading: 20,
  /** 24px — Hero KPI numbers (Account Balance, Floating P/L, large trailing pip digits). */
  hero: 24,
  /** 28px — Prominent feature headers, trade execution hero numbers, splash brand titles. */
  displaySm: 28,
  /** 32px — Full-width hero balances & Net P/L display figures. */
  display: 32,
  /** 36px — Oversized split-pip price displays on Symbol Details & Order Ticket modals. */
  displayLg: 36,
} as const;

export type FontSizeToken = keyof typeof FONT_SIZE;

/** Harmonized line-height scale paired with `FONT_SIZE` (multi-script safe for all 15 locales). */
export const LINE_HEIGHT = {
  nano: 11,
  micro: 13,
  xs: 15,
  sm: 16,
  md: 18,
  base: 20,
  lg: 21,
  xl: 22,
  titleSm: 22,
  title: 24,
  heading: 26,
  hero: 30,
  displaySm: 34,
  display: 38,
  displayLg: 42,
} as const;

export type LineHeightToken = keyof typeof LINE_HEIGHT;

/** Optical letter-spacing scale (tighter on display/hero figures, open on uppercase overlines). */
export const LETTER_SPACING = {
  displayLg: -0.7,
  display: -0.6,
  hero: -0.4,
  heading: -0.3,
  title: -0.2,
  subtle: -0.1,
  normal: 0,
  badge: 0.2,
  caps: 0.35,
  overline: 0.5,
} as const;

export type LetterSpacingToken = keyof typeof LETTER_SPACING;

/** Shared OpenType tabular-lining-numerals flag for all dynamic financial numbers. */
export const TABULAR_NUMS: NonNullable<TextStyle['fontVariant']> = ['tabular-nums'];

/** Global accessibility font-scale ceilings so Dynamic Type stays readable without breaking chrome. */
export const MAX_FONT_SIZE_MULTIPLIER = {
  chrome: 1.35,
  button: 1.35,
  tabular: 1.35,
  heading: 1.5,
  body: 1.8,
} as const;

export type FontWeightScale = Readonly<{
  /** `'400'` — Body copy, descriptions, subtitles, timestamps, hints, text inputs, legal prose. */
  regular: TextStyle['fontWeight'];
  /** `'500'` — Workhorse UI: list row titles, form labels, secondary numbers, chips, navigation items. */
  medium: TextStyle['fontWeight'];
  /**
   * Platform-calibrated UI semibold:
   * - iOS: `'600'` (SF Pro Semibold)
   * - Android: `'500'` (Roboto Medium — matches Material 3 & prevents OEM static-Roboto snapping to heavy Bold)
   */
  uiSemibold: TextStyle['fontWeight'];
  /** `'600'` — True structural emphasis: symbol tickers, Bid/Ask prices, position P/L, primary CTAs, section headings. */
  semibold: TextStyle['fontWeight'];
  /** `'700'` — Hero focal emphasis ONLY: Account Balance, Floating P/L, large trailing pip digits. */
  bold: TextStyle['fontWeight'];
}>;

export type FontWeightToken = keyof FontWeightScale;

export type FontFamilyScale = Readonly<{
  /** Monospace font for server logs, terminal diagnostics, and raw identifiers. */
  mono: string;
  /** Web/WebView CSS sans-serif stack harmonizing SF Pro, Roboto, and system fallbacks. */
  webSans: string;
}>;

/**
 * Pure factory that produces the complete platform-calibrated typography system
 * for `'ios'`, `'android'`, or `'web'`. Exported for deterministic cross-platform
 * unit testing as well as runtime consumption.
 */
export function createTypographySystem(platform: TypographyPlatform) {
  const isIos = platform === 'ios';
  const isAndroid = platform === 'android';

  const fontWeight: FontWeightScale = {
    regular: '400',
    medium: '500',
    uiSemibold: isIos ? '600' : '500',
    semibold: '600',
    bold: '700',
  };

  const fontFamily: FontFamilyScale = {
    mono: isIos ? 'Menlo' : isAndroid ? 'monospace' : 'ui-monospace, SFMono-Regular, Menlo, monospace',
    webSans: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Roboto', 'Segoe UI', sans-serif",
  };

  /** Removes Android's default extra ascender/descender padding for pixel-accurate vertical centering. */
  const textMetrics: Pick<TextStyle, 'includeFontPadding'> = isAndroid
    ? { includeFontPadding: false }
    : {};

  const type = {
    // ── Display & Hero Financial KPIs ─────────────────────────────────────────
    displayLg: {
      fontSize: FONT_SIZE.displayLg,
      lineHeight: LINE_HEIGHT.displayLg,
      fontWeight: fontWeight.bold,
      letterSpacing: isIos ? LETTER_SPACING.displayLg : -0.5,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    display: {
      fontSize: FONT_SIZE.display,
      lineHeight: LINE_HEIGHT.display,
      fontWeight: fontWeight.bold,
      letterSpacing: isIos ? LETTER_SPACING.display : -0.45,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    hero: {
      fontSize: FONT_SIZE.hero,
      lineHeight: LINE_HEIGHT.hero,
      fontWeight: fontWeight.bold,
      letterSpacing: isIos ? LETTER_SPACING.hero : -0.3,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    kpi: {
      fontSize: FONT_SIZE.hero,
      lineHeight: LINE_HEIGHT.hero,
      fontWeight: fontWeight.bold,
      letterSpacing: isIos ? LETTER_SPACING.hero : -0.3,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    kpiCompact: {
      fontSize: FONT_SIZE.heading,
      lineHeight: LINE_HEIGHT.heading,
      fontWeight: fontWeight.semibold,
      letterSpacing: isIos ? LETTER_SPACING.heading : -0.2,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    // ── Navigation & Section Headings ─────────────────────────────────────────
    screenTitle: {
      fontSize: isIos ? FONT_SIZE.titleSm : FONT_SIZE.title,
      lineHeight: isIos ? LINE_HEIGHT.titleSm : LINE_HEIGHT.title,
      fontWeight: fontWeight.uiSemibold,
      letterSpacing: isIos ? -0.35 : -0.15,
      ...textMetrics,
    } satisfies TextStyle,

    modalTitle: {
      fontSize: FONT_SIZE.heading,
      lineHeight: LINE_HEIGHT.heading,
      fontWeight: fontWeight.semibold,
      letterSpacing: isIos ? LETTER_SPACING.heading : -0.2,
      ...textMetrics,
    } satisfies TextStyle,

    sectionTitle: {
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: fontWeight.semibold,
      letterSpacing: isIos ? -0.25 : -0.1,
      ...textMetrics,
    } satisfies TextStyle,

    cardTitle: {
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: fontWeight.uiSemibold,
      letterSpacing: isIos ? LETTER_SPACING.title : -0.1,
      ...textMetrics,
    } satisfies TextStyle,

    overline: {
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: fontWeight.uiSemibold,
      letterSpacing: LETTER_SPACING.overline,
      textTransform: 'uppercase',
      ...textMetrics,
    } satisfies TextStyle,

    // ── Trading & Financial Data (Tabular Numerals) ───────────────────────────
    symbol: {
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: fontWeight.semibold,
      letterSpacing: isIos ? -0.15 : -0.1,
      ...textMetrics,
    } satisfies TextStyle,

    price: {
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: fontWeight.semibold,
      letterSpacing: isIos ? -0.15 : -0.1,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    priceCompact: {
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: fontWeight.semibold,
      letterSpacing: LETTER_SPACING.normal,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    dataValue: {
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: fontWeight.medium,
      letterSpacing: LETTER_SPACING.normal,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    dataValueStrong: {
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: fontWeight.semibold,
      letterSpacing: LETTER_SPACING.normal,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    // ── Lists, Body Copy & Form Controls ──────────────────────────────────────
    rowTitle: {
      fontSize: FONT_SIZE.lg,
      lineHeight: LINE_HEIGHT.lg,
      fontWeight: fontWeight.medium,
      letterSpacing: isIos ? LETTER_SPACING.subtle : LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    rowValue: {
      fontSize: FONT_SIZE.lg,
      lineHeight: LINE_HEIGHT.lg,
      fontWeight: fontWeight.uiSemibold,
      letterSpacing: isIos ? LETTER_SPACING.subtle : LETTER_SPACING.normal,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,

    body: {
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: fontWeight.regular,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    bodyMedium: {
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: fontWeight.medium,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    bodyCompact: {
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: fontWeight.regular,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    input: {
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: fontWeight.regular,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    inputCompact: {
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: fontWeight.regular,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    // ── Buttons, Badges, Captions & Code ──────────────────────────────────────
    button: {
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: fontWeight.semibold,
      letterSpacing: isIos ? LETTER_SPACING.subtle : LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    buttonSm: {
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: fontWeight.uiSemibold,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    buttonXs: {
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: fontWeight.uiSemibold,
      letterSpacing: 0.1,
      ...textMetrics,
    } satisfies TextStyle,

    caption: {
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: fontWeight.regular,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    captionMedium: {
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: fontWeight.medium,
      letterSpacing: LETTER_SPACING.normal,
      ...textMetrics,
    } satisfies TextStyle,

    badge: {
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: fontWeight.uiSemibold,
      letterSpacing: LETTER_SPACING.badge,
      ...textMetrics,
    } satisfies TextStyle,

    micro: {
      fontSize: FONT_SIZE.micro,
      lineHeight: LINE_HEIGHT.micro,
      fontWeight: fontWeight.medium,
      letterSpacing: isIos ? 0.1 : 0.2,
      ...textMetrics,
    } satisfies TextStyle,

    mono: {
      fontFamily: fontFamily.mono,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      fontWeight: fontWeight.regular,
      letterSpacing: LETTER_SPACING.normal,
      fontVariant: TABULAR_NUMS,
      ...textMetrics,
    } satisfies TextStyle,
  } as const;

  return {
    platform,
    fontSize: FONT_SIZE,
    fontWeight,
    lineHeight: LINE_HEIGHT,
    letterSpacing: LETTER_SPACING,
    fontFamily,
    textMetrics,
    type,
  } as const;
}

const ACTIVE_TYPOGRAPHY = createTypographySystem(ACTIVE_TYPOGRAPHY_PLATFORM);

/** Active runtime global font-weight scale (iOS & Android platform-calibrated). */
export const FONT_WEIGHT = ACTIVE_TYPOGRAPHY.fontWeight;

/** Active runtime global font-family helpers. */
export const FONT_FAMILY = ACTIVE_TYPOGRAPHY.fontFamily;

/** Android `includeFontPadding: false` alignment helper (no-op on iOS/Web). */
export const TEXT_METRICS = ACTIVE_TYPOGRAPHY.textMetrics;

/** Active runtime semantic global typography presets (`TYPE.screenTitle`, `TYPE.symbol`, `TYPE.body`, etc.). */
export const TYPE = ACTIVE_TYPOGRAPHY.type;

export type TypographyVariant = keyof typeof TYPE;
