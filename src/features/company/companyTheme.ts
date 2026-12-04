/**
 * Exact Dark & Light MT5-parity design tokens for the RTX5 Company section.
 */

export interface CompanyTheme {
  isDark: boolean;
  bgContainer: string;
  bgBody: string;
  bgWebView: string;
  bgToolbar: string;
  borderToolbar: string;
  btnBg: string;
  btnBgPressed: string;
  btnBorder: string;
  btnText: string;
  btnTextPressed: string;
  statusText: string;
  fallbackStateText: string;
  errorCardBg: string;
  errorCardBorder: string;
  accent: string;
  toolbarHeightMobile: number;
  toolbarHeightTablet: number;
}

export const COMPANY_DARK_THEME: Readonly<CompanyTheme> = Object.freeze({
  isDark: true,
  bgContainer: '#1f1f1f',
  bgBody: '#1f1f1f',
  bgWebView: '#1f1f1f',
  bgToolbar: '#2f2f2f',
  borderToolbar: '#444444',
  btnBg: '#2a2a2a',
  btnBgPressed: '#3d3d3d',
  btnBorder: 'rgba(68, 68, 68, 0.85)',
  btnText: '#e2e2e8',
  btnTextPressed: '#ffffff',
  statusText: '#a1a1aa',
  fallbackStateText: '#808088',
  errorCardBg: '#2a2a2a',
  errorCardBorder: '#444444',
  accent: '#347DFF',
  toolbarHeightMobile: 38,
  toolbarHeightTablet: 27,
});

export const COMPANY_LIGHT_THEME: Readonly<CompanyTheme> = Object.freeze({
  isDark: false,
  bgContainer: '#ffffff',
  bgBody: '#ffffff',
  bgWebView: '#ffffff',
  bgToolbar: '#f0f0f0',
  borderToolbar: '#a0a0a0',
  btnBg: '#ffffff',
  btnBgPressed: '#e4e4e4',
  btnBorder: '#a0a0a0',
  btnText: '#000000',
  btnTextPressed: '#000000',
  statusText: '#6d6d6d',
  fallbackStateText: '#6d6d6d',
  errorCardBg: '#f0f0f0',
  errorCardBorder: '#a0a0a0',
  accent: '#2563EB',
  toolbarHeightMobile: 38,
  toolbarHeightTablet: 27,
});

export function getCompanyTheme(isDark: boolean): Readonly<CompanyTheme> {
  return isDark ? COMPANY_DARK_THEME : COMPANY_LIGHT_THEME;
}
