/**
 * Dark & Light editorial design tokens for the RTX5 Market News section.
 * Modeled on Google News Material 3 surfaces (crisp white light canvas, deep
 * OLED charcoal dark canvas, calm Google Blue accents, hairline feed dividers)
 * while preserving all desktop/tablet terminal contract tokens.
 */

export interface NewsCategoryTone {
  fg: string;
  bg: string;
  border: string;
}

export interface NewsSourceTone {
  fg: string;
  bg: string;
}

export interface NewsPalette {
  isDark: boolean;
  // Core terminal contract tokens (preserved for tablet & test parity)
  bgRoot: string;
  bgPanel: string;
  bgHeader: string;
  bgRowEven: string;
  bgRowOdd: string;
  bgRowPressed: string;
  bgTabBar: string;
  bgTabActive: string;
  bgTableHeader: string;
  bgControl: string;
  bgControlActive: string;
  bgSummaryBar: string;
  bgBadge: string;
  borderPrimary: string;
  borderHeader: string;
  borderGrid: string;
  textPrimary: string;
  textSecondary: string;
  textInactiveTab: string;
  textMuted: string;
  textSummary: string;
  summaryFontWeight: '600' | '700';
  selectedRowBg: string;
  selectedRowText: string;
  selectedRowBorder: string;
  importantIcon: string;
  importantIconSelected: string;
  unreadDot: string;
  warningBanner: string;
  warningBannerBg: string;
  accent: string;

  // Google News Material 3 editorial surfaces & typography tokens
  surfaceCanvas: string;
  surfaceHeader: string;
  surfaceCard: string;
  surfaceCardRead: string;
  surfaceCardPressed: string;
  surfaceCardSelected: string;
  surfaceControl: string;
  surfaceSegmentTrack: string;
  surfaceSegmentActive: string;
  surfaceFooter: string;
  surfaceReader: string;
  surfaceChipIdle: string;
  surfaceChipActive: string;
  borderCard: string;
  borderSubtle: string;
  borderDivider: string;
  borderSelected: string;
  textHeadline: string;
  textHeadlineRead: string;
  textExcerpt: string;
  accentBrand: string;
  accentSoft: string;
  accentBorder: string;
  importantAccent: string;
  importantBg: string;
  importantBorder: string;
  liveDot: string;
  livePillBg: string;
  livePillBorder: string;
  skeletonBg: string;
  skeletonBgStrong: string;
  sourceAvatarBg: string;
  sourceAvatarText: string;
}

export const NEWS_DARK_PALETTE: Readonly<NewsPalette> = Object.freeze({
  isDark: true,
  bgRoot: '#131314',
  bgPanel: '#1E1F20',
  bgHeader: '#131314',
  bgRowEven: '#1E1F20',
  bgRowOdd: '#242528',
  bgRowPressed: '#2C2E33',
  bgTabBar: '#1E1F20',
  bgTabActive: '#131314',
  bgTableHeader: '#1B1C1E',
  bgControl: '#282A2D',
  bgControlActive: '#323539',
  bgSummaryBar: '#191a1e',
  bgBadge: 'rgba(138, 180, 248, 0.16)',
  borderPrimary: '#3C4043',
  borderHeader: 'rgba(255, 255, 255, 0.10)',
  borderGrid: 'rgba(255, 255, 255, 0.08)',
  textPrimary: '#E8EAED',
  textSecondary: '#9AA0A6',
  textInactiveTab: '#BDC1C6',
  textMuted: '#80868B',
  textSummary: '#E8EAED',
  summaryFontWeight: '600',
  selectedRowBg: '#0078d7',
  selectedRowText: '#ffffff',
  selectedRowBorder: 'rgba(255, 255, 255, 0.22)',
  importantIcon: '#8AB4F8',
  importantIconSelected: '#ffffff',
  unreadDot: '#8AB4F8',
  warningBanner: '#FBBF24',
  warningBannerBg: 'rgba(251, 191, 36, 0.12)',
  accent: '#8AB4F8',

  // Google News authentic Material 3 Dark palette
  surfaceCanvas: '#131314',
  surfaceHeader: '#131314',
  surfaceCard: '#131314',
  surfaceCardRead: '#131314',
  surfaceCardPressed: '#1F2023',
  surfaceCardSelected: 'rgba(138, 180, 248, 0.11)',
  surfaceControl: '#1E1F22',
  surfaceSegmentTrack: '#1E1F22',
  surfaceSegmentActive: '#2A2C30',
  surfaceFooter: '#18191B',
  surfaceReader: '#18191C',
  surfaceChipIdle: '#202225',
  surfaceChipActive: 'rgba(138, 180, 248, 0.18)',
  borderCard: 'rgba(255, 255, 255, 0.10)',
  borderSubtle: 'rgba(255, 255, 255, 0.08)',
  borderDivider: 'rgba(255, 255, 255, 0.09)',
  borderSelected: 'rgba(138, 180, 248, 0.50)',
  textHeadline: '#F1F3F4',
  textHeadlineRead: '#9AA0A6',
  textExcerpt: '#BDC1C6',
  accentBrand: '#8AB4F8',
  accentSoft: 'rgba(138, 180, 248, 0.16)',
  accentBorder: 'rgba(138, 180, 248, 0.34)',
  importantAccent: '#FBBF24',
  importantBg: 'rgba(251, 191, 36, 0.14)',
  importantBorder: 'rgba(251, 191, 36, 0.30)',
  liveDot: '#34D399',
  livePillBg: 'rgba(52, 211, 153, 0.12)',
  livePillBorder: 'rgba(52, 211, 153, 0.26)',
  skeletonBg: 'rgba(255, 255, 255, 0.07)',
  skeletonBgStrong: 'rgba(255, 255, 255, 0.11)',
  sourceAvatarBg: 'rgba(138, 180, 248, 0.16)',
  sourceAvatarText: '#8AB4F8',
});

export const NEWS_LIGHT_PALETTE: Readonly<NewsPalette> = Object.freeze({
  isDark: false,
  bgRoot: '#ffffff',
  bgPanel: '#ffffff',
  bgHeader: '#ffffff',
  bgRowEven: '#F8F9FA',
  bgRowOdd: '#ffffff',
  bgRowPressed: '#EDF2FC',
  bgTabBar: '#F1F3F4',
  bgTabActive: '#ffffff',
  bgTableHeader: '#F8F9FA',
  bgControl: '#F1F3F4',
  bgControlActive: '#E8F0FE',
  bgSummaryBar: '#c8c8c8',
  bgBadge: 'rgba(26, 115, 232, 0.10)',
  borderPrimary: '#DADCE0',
  borderHeader: '#E8EAED',
  borderGrid: '#E8EAED',
  textPrimary: '#202124',
  textSecondary: '#5F6368',
  textInactiveTab: '#5F6368',
  textMuted: '#70757A',
  textSummary: '#202124',
  summaryFontWeight: '700',
  selectedRowBg: '#0078d7',
  selectedRowText: '#ffffff',
  selectedRowBorder: 'rgba(255, 255, 255, 0.25)',
  importantIcon: '#1A73E8',
  importantIconSelected: '#ffffff',
  unreadDot: '#1A73E8',
  warningBanner: '#B45309',
  warningBannerBg: 'rgba(217, 119, 6, 0.10)',
  accent: '#1A73E8',

  // Google News authentic Material 3 Light palette
  surfaceCanvas: '#FFFFFF',
  surfaceHeader: '#FFFFFF',
  surfaceCard: '#FFFFFF',
  surfaceCardRead: '#FFFFFF',
  surfaceCardPressed: '#F1F3F4',
  surfaceCardSelected: '#E8F0FE',
  surfaceControl: '#F1F3F4',
  surfaceSegmentTrack: '#F1F3F4',
  surfaceSegmentActive: '#FFFFFF',
  surfaceFooter: '#F8F9FA',
  surfaceReader: '#FFFFFF',
  surfaceChipIdle: '#F1F3F4',
  surfaceChipActive: '#E8F0FE',
  borderCard: '#DADCE0',
  borderSubtle: '#E8EAED',
  borderDivider: '#E8EAED',
  borderSelected: 'rgba(26, 115, 232, 0.45)',
  textHeadline: '#202124',
  textHeadlineRead: '#5F6368',
  textExcerpt: '#4B5056',
  accentBrand: '#1A73E8',
  accentSoft: '#E8F0FE',
  accentBorder: 'rgba(26, 115, 232, 0.28)',
  importantAccent: '#D97706',
  importantBg: 'rgba(217, 119, 6, 0.10)',
  importantBorder: 'rgba(217, 119, 6, 0.26)',
  liveDot: '#16A34A',
  livePillBg: 'rgba(22, 163, 74, 0.10)',
  livePillBorder: 'rgba(22, 163, 74, 0.24)',
  skeletonBg: '#EEF1F4',
  skeletonBgStrong: '#E2E6EB',
  sourceAvatarBg: '#E8F0FE',
  sourceAvatarText: '#1A73E8',
});

export function getNewsPalette(isDark: boolean): NewsPalette {
  return isDark ? NEWS_DARK_PALETTE : NEWS_LIGHT_PALETTE;
}

const CATEGORY_TONES_DARK: readonly NewsCategoryTone[] = [
  { fg: '#34D399', bg: 'rgba(52, 211, 153, 0.14)', border: 'rgba(52, 211, 153, 0.28)' },
  { fg: '#8AB4F8', bg: 'rgba(138, 180, 248, 0.14)', border: 'rgba(138, 180, 248, 0.28)' },
  { fg: '#2DD4BF', bg: 'rgba(45, 212, 191, 0.14)', border: 'rgba(45, 212, 191, 0.28)' },
  { fg: '#38BDF8', bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.28)' },
  { fg: '#C084FC', bg: 'rgba(192, 132, 252, 0.14)', border: 'rgba(192, 132, 252, 0.28)' },
  { fg: '#FBBF24', bg: 'rgba(251, 191, 36, 0.14)', border: 'rgba(251, 191, 36, 0.28)' },
  { fg: '#F87171', bg: 'rgba(248, 113, 113, 0.14)', border: 'rgba(248, 113, 113, 0.28)' },
];

const CATEGORY_TONES_LIGHT: readonly NewsCategoryTone[] = [
  { fg: '#047857', bg: '#D1FAE5', border: 'rgba(4, 120, 87, 0.22)' },
  { fg: '#1A73E8', bg: '#E8F0FE', border: 'rgba(26, 115, 232, 0.24)' },
  { fg: '#0F766E', bg: '#CCFBF1', border: 'rgba(15, 118, 110, 0.22)' },
  { fg: '#0369A1', bg: '#E0F2FE', border: 'rgba(3, 105, 161, 0.22)' },
  { fg: '#7E22CE', bg: '#F3E8FF', border: 'rgba(126, 34, 206, 0.22)' },
  { fg: '#B45309', bg: '#FEF3C7', border: 'rgba(180, 83, 9, 0.22)' },
  { fg: '#C5221F', bg: '#FCE8E6', border: 'rgba(197, 34, 31, 0.22)' },
];

/**
 * Deterministic editorial badge tones for any dynamic backend category slug.
 */
export function getNewsCategoryTone(category: string, isDark: boolean): NewsCategoryTone {
  const key = (category || '').trim().toLowerCase();
  if (!key) {
    return isDark
      ? { fg: '#9AA0A6', bg: 'rgba(154, 160, 166, 0.14)', border: 'rgba(154, 160, 166, 0.24)' }
      : { fg: '#5F6368', bg: '#F1F3F4', border: '#DADCE0' };
  }
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
  }
  const palette = isDark ? CATEGORY_TONES_DARK : CATEGORY_TONES_LIGHT;
  return palette[hash % palette.length];
}

const SOURCE_TONES_DARK: readonly NewsSourceTone[] = [
  { fg: '#8AB4F8', bg: 'rgba(138, 180, 248, 0.18)' },
  { fg: '#FBBF24', bg: 'rgba(251, 191, 36, 0.18)' },
  { fg: '#34D399', bg: 'rgba(52, 211, 153, 0.18)' },
  { fg: '#F87171', bg: 'rgba(248, 113, 113, 0.18)' },
  { fg: '#C084FC', bg: 'rgba(192, 132, 252, 0.18)' },
  { fg: '#38BDF8', bg: 'rgba(56, 189, 248, 0.18)' },
];

const SOURCE_TONES_LIGHT: readonly NewsSourceTone[] = [
  { fg: '#1A73E8', bg: '#E8F0FE' },
  { fg: '#B45309', bg: '#FEF3C7' },
  { fg: '#047857', bg: '#D1FAE5' },
  { fg: '#C5221F', bg: '#FCE8E6' },
  { fg: '#7627BB', bg: '#F3E8FD' },
  { fg: '#0277BD', bg: '#E1F5FE' },
];

/**
 * Deterministic Google News–style publisher favicon badge tint so each outlet
 * (`Reuters`, `FXStreet`, `Bloomberg`, etc.) keeps a distinct, recognizable brand color.
 */
export function getNewsSourceTone(source: string, isDark: boolean): NewsSourceTone {
  const normalized = (source || 'market wire').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = ((hash << 5) - hash + normalized.charCodeAt(i)) | 0;
  }
  const palette = isDark ? SOURCE_TONES_DARK : SOURCE_TONES_LIGHT;
  return palette[Math.abs(hash) % palette.length];
}
