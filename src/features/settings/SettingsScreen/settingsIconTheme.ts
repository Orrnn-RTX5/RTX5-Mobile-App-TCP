// =============================================================================
// FILE: src/features/settings/SettingsScreen/settingsIconTheme.ts
//
// Pure, zero-RN-dependency satin-matte squircle palette for SettingsScreen row
// icons so both UI components and plain Node unit tests can import it cleanly.
// =============================================================================

export type SettingsVectorIconTheme = Readonly<{
  bg: string;
  border: string;
  glyph: string;
}>;

// Curated institutional satin-matte squircle palette per Settings icon key.
// High-contrast pure-white vector glyphs on refined jewel-satin tiles eliminate
// muddy monochrome dark-blue boxes while preserving instant visual scannability.
export const SETTINGS_ROW_ICON_THEMES: Readonly<
  Record<'dark' | 'light', Record<string, SettingsVectorIconTheme>>
> = {
  dark: {
    'person-circle-outline': { bg: '#2563EB', border: 'rgba(147, 197, 253, 0.28)', glyph: '#FFFFFF' },
    'person-add-outline': { bg: '#2563EB', border: 'rgba(147, 197, 253, 0.28)', glyph: '#FFFFFF' },
    'calendar-outline': { bg: '#E11D48', border: 'rgba(253, 164, 175, 0.28)', glyph: '#FFFFFF' },
    'globe-outline': { bg: '#0284C7', border: 'rgba(125, 211, 252, 0.28)', glyph: '#FFFFFF' },
    charts: { bg: '#059669', border: 'rgba(110, 231, 183, 0.28)', glyph: '#FFFFFF' },
    'stats-chart-outline': { bg: '#059669', border: 'rgba(110, 231, 183, 0.28)', glyph: '#FFFFFF' },
    'newspaper-outline': { bg: '#4F46E5', border: 'rgba(165, 180, 252, 0.28)', glyph: '#FFFFFF' },
    'notifications-outline': { bg: '#D97706', border: 'rgba(252, 211, 77, 0.28)', glyph: '#FFFFFF' },
    'document-text-outline': { bg: '#0D9488', border: 'rgba(94, 234, 212, 0.28)', glyph: '#FFFFFF' },
    'moon-outline': { bg: '#6D28D9', border: 'rgba(196, 181, 253, 0.28)', glyph: '#FFFFFF' },
    'sunny-outline': { bg: '#D97706', border: 'rgba(252, 211, 77, 0.28)', glyph: '#FFFFFF' },
    'contrast-outline': { bg: '#6D28D9', border: 'rgba(196, 181, 253, 0.28)', glyph: '#FFFFFF' },
    'flash-outline': { bg: '#EA580C', border: 'rgba(253, 186, 116, 0.28)', glyph: '#FFFFFF' },
    'headset-outline': { bg: '#334155', border: 'rgba(203, 213, 225, 0.22)', glyph: '#FFFFFF' },
    'bug-outline': { bg: '#BE123C', border: 'rgba(253, 164, 175, 0.26)', glyph: '#FFFFFF' },
    'hardware-chip-outline': { bg: '#0891B2', border: 'rgba(103, 232, 249, 0.28)', glyph: '#FFFFFF' },
    'help-circle-outline': { bg: '#1D4ED8', border: 'rgba(147, 197, 253, 0.28)', glyph: '#FFFFFF' },
    'help-buoy-outline': { bg: '#1D4ED8', border: 'rgba(147, 197, 253, 0.28)', glyph: '#FFFFFF' },
    'chatbubble-ellipses-outline': { bg: '#334155', border: 'rgba(203, 213, 225, 0.22)', glyph: '#FFFFFF' },
    'swap-horizontal-outline': { bg: '#0284C7', border: 'rgba(125, 211, 252, 0.28)', glyph: '#FFFFFF' },
    'briefcase-outline': { bg: '#4F46E5', border: 'rgba(165, 180, 252, 0.28)', glyph: '#FFFFFF' },
    'trending-up-outline': { bg: '#059669', border: 'rgba(110, 231, 183, 0.28)', glyph: '#FFFFFF' },
    'time-outline': { bg: '#D97706', border: 'rgba(252, 211, 77, 0.28)', glyph: '#FFFFFF' },
    'layers-outline': { bg: '#0284C7', border: 'rgba(125, 211, 252, 0.28)', glyph: '#FFFFFF' },
    'finger-print-outline': { bg: '#0891B2', border: 'rgba(103, 232, 249, 0.28)', glyph: '#FFFFFF' },
    'eye-outline': { bg: '#0284C7', border: 'rgba(125, 211, 252, 0.28)', glyph: '#FFFFFF' },
    'trophy-outline': { bg: '#D97706', border: 'rgba(252, 211, 77, 0.28)', glyph: '#FFFFFF' },
    'wallet-outline': { bg: '#059669', border: 'rgba(110, 231, 183, 0.28)', glyph: '#FFFFFF' },
    'key-outline': { bg: '#4F46E5', border: 'rgba(165, 180, 252, 0.28)', glyph: '#FFFFFF' },
    'reader-outline': { bg: '#334155', border: 'rgba(203, 213, 225, 0.22)', glyph: '#FFFFFF' },
    'server-outline': { bg: '#0891B2', border: 'rgba(103, 232, 249, 0.28)', glyph: '#FFFFFF' },
    'swap-vertical-outline': { bg: '#2563EB', border: 'rgba(147, 197, 253, 0.28)', glyph: '#FFFFFF' },
    'pulse-outline': { bg: '#E11D48', border: 'rgba(253, 164, 175, 0.28)', glyph: '#FFFFFF' },
    'hourglass-outline': { bg: '#6D28D9', border: 'rgba(196, 181, 253, 0.28)', glyph: '#FFFFFF' },
    'pie-chart-outline': { bg: '#0D9488', border: 'rgba(94, 234, 212, 0.28)', glyph: '#FFFFFF' },
    'git-compare-outline': { bg: '#0284C7', border: 'rgba(125, 211, 252, 0.28)', glyph: '#FFFFFF' },
    'checkmark-done-outline': { bg: '#059669', border: 'rgba(110, 231, 183, 0.28)', glyph: '#FFFFFF' },
    'information-circle-outline': { bg: '#2563EB', border: 'rgba(147, 197, 253, 0.28)', glyph: '#FFFFFF' },
    'grid-outline': { bg: '#4F46E5', border: 'rgba(165, 180, 252, 0.28)', glyph: '#FFFFFF' },
    'brush-outline': { bg: '#EA580C', border: 'rgba(253, 186, 116, 0.28)', glyph: '#FFFFFF' },
    'color-palette-outline': { bg: '#6D28D9', border: 'rgba(196, 181, 253, 0.28)', glyph: '#FFFFFF' },
    'play-back-outline': { bg: '#0891B2', border: 'rgba(103, 232, 249, 0.28)', glyph: '#FFFFFF' },
    'analytics-outline': { bg: '#0D9488', border: 'rgba(94, 234, 212, 0.28)', glyph: '#FFFFFF' },
    'keypad-outline': { bg: '#4F46E5', border: 'rgba(165, 180, 252, 0.28)', glyph: '#FFFFFF' },
    'eye-off-outline': { bg: '#334155', border: 'rgba(203, 213, 225, 0.22)', glyph: '#FFFFFF' },
    'wifi-outline': { bg: '#059669', border: 'rgba(110, 231, 183, 0.28)', glyph: '#FFFFFF' },
    'cloud-download-outline': { bg: '#2563EB', border: 'rgba(147, 197, 253, 0.28)', glyph: '#FFFFFF' },
    'settings-outline': { bg: '#4F46E5', border: 'rgba(165, 180, 252, 0.28)', glyph: '#FFFFFF' },
    'person-remove-outline': { bg: '#DC2626', border: 'rgba(252, 165, 165, 0.28)', glyph: '#FFFFFF' },
    'list-outline': { bg: '#0D9488', border: 'rgba(94, 234, 212, 0.28)', glyph: '#FFFFFF' },
    'shield-checkmark-outline': { bg: '#6D28D9', border: 'rgba(196, 181, 253, 0.28)', glyph: '#FFFFFF' },
    'lock-closed-outline': { bg: '#E11D48', border: 'rgba(253, 164, 175, 0.28)', glyph: '#FFFFFF' },
    about: { bg: '#131722', border: 'rgba(255, 255, 255, 0.16)', glyph: '#FFFFFF' },
    'log-out-outline': { bg: '#DC2626', border: 'rgba(252, 165, 165, 0.28)', glyph: '#FFFFFF' },
  },
  light: {
    'person-circle-outline': { bg: '#2563EB', border: 'rgba(37, 99, 235, 0.22)', glyph: '#FFFFFF' },
    'person-add-outline': { bg: '#2563EB', border: 'rgba(37, 99, 235, 0.22)', glyph: '#FFFFFF' },
    'calendar-outline': { bg: '#E11D48', border: 'rgba(225, 29, 72, 0.22)', glyph: '#FFFFFF' },
    'globe-outline': { bg: '#0284C7', border: 'rgba(2, 132, 199, 0.22)', glyph: '#FFFFFF' },
    charts: { bg: '#059669', border: 'rgba(5, 150, 105, 0.22)', glyph: '#FFFFFF' },
    'stats-chart-outline': { bg: '#059669', border: 'rgba(5, 150, 105, 0.22)', glyph: '#FFFFFF' },
    'newspaper-outline': { bg: '#4F46E5', border: 'rgba(79, 70, 229, 0.22)', glyph: '#FFFFFF' },
    'notifications-outline': { bg: '#D97706', border: 'rgba(217, 119, 6, 0.22)', glyph: '#FFFFFF' },
    'document-text-outline': { bg: '#0D9488', border: 'rgba(13, 148, 136, 0.22)', glyph: '#FFFFFF' },
    'moon-outline': { bg: '#6D28D9', border: 'rgba(109, 40, 217, 0.22)', glyph: '#FFFFFF' },
    'sunny-outline': { bg: '#D97706', border: 'rgba(217, 119, 6, 0.22)', glyph: '#FFFFFF' },
    'contrast-outline': { bg: '#6D28D9', border: 'rgba(109, 40, 217, 0.22)', glyph: '#FFFFFF' },
    'flash-outline': { bg: '#EA580C', border: 'rgba(234, 88, 12, 0.22)', glyph: '#FFFFFF' },
    'headset-outline': { bg: '#475569', border: 'rgba(71, 85, 105, 0.22)', glyph: '#FFFFFF' },
    'bug-outline': { bg: '#BE123C', border: 'rgba(190, 18, 60, 0.22)', glyph: '#FFFFFF' },
    'hardware-chip-outline': { bg: '#0891B2', border: 'rgba(8, 145, 178, 0.22)', glyph: '#FFFFFF' },
    'help-circle-outline': { bg: '#1D4ED8', border: 'rgba(29, 78, 216, 0.22)', glyph: '#FFFFFF' },
    'help-buoy-outline': { bg: '#1D4ED8', border: 'rgba(29, 78, 216, 0.22)', glyph: '#FFFFFF' },
    'chatbubble-ellipses-outline': { bg: '#475569', border: 'rgba(71, 85, 105, 0.22)', glyph: '#FFFFFF' },
    'swap-horizontal-outline': { bg: '#0284C7', border: 'rgba(2, 132, 199, 0.22)', glyph: '#FFFFFF' },
    'briefcase-outline': { bg: '#4F46E5', border: 'rgba(79, 70, 229, 0.22)', glyph: '#FFFFFF' },
    'trending-up-outline': { bg: '#059669', border: 'rgba(5, 150, 105, 0.22)', glyph: '#FFFFFF' },
    'time-outline': { bg: '#D97706', border: 'rgba(217, 119, 6, 0.22)', glyph: '#FFFFFF' },
    'layers-outline': { bg: '#0284C7', border: 'rgba(2, 132, 199, 0.22)', glyph: '#FFFFFF' },
    'finger-print-outline': { bg: '#0891B2', border: 'rgba(8, 145, 178, 0.22)', glyph: '#FFFFFF' },
    'eye-outline': { bg: '#0284C7', border: 'rgba(2, 132, 199, 0.22)', glyph: '#FFFFFF' },
    'trophy-outline': { bg: '#D97706', border: 'rgba(217, 119, 6, 0.22)', glyph: '#FFFFFF' },
    'wallet-outline': { bg: '#059669', border: 'rgba(5, 150, 105, 0.22)', glyph: '#FFFFFF' },
    'key-outline': { bg: '#4F46E5', border: 'rgba(79, 70, 229, 0.22)', glyph: '#FFFFFF' },
    'reader-outline': { bg: '#475569', border: 'rgba(71, 85, 105, 0.22)', glyph: '#FFFFFF' },
    'server-outline': { bg: '#0891B2', border: 'rgba(8, 145, 178, 0.22)', glyph: '#FFFFFF' },
    'swap-vertical-outline': { bg: '#2563EB', border: 'rgba(37, 99, 235, 0.22)', glyph: '#FFFFFF' },
    'pulse-outline': { bg: '#E11D48', border: 'rgba(225, 29, 72, 0.22)', glyph: '#FFFFFF' },
    'hourglass-outline': { bg: '#6D28D9', border: 'rgba(109, 40, 217, 0.22)', glyph: '#FFFFFF' },
    'pie-chart-outline': { bg: '#0D9488', border: 'rgba(13, 148, 136, 0.22)', glyph: '#FFFFFF' },
    'git-compare-outline': { bg: '#0284C7', border: 'rgba(2, 132, 199, 0.22)', glyph: '#FFFFFF' },
    'checkmark-done-outline': { bg: '#059669', border: 'rgba(5, 150, 105, 0.22)', glyph: '#FFFFFF' },
    'information-circle-outline': { bg: '#2563EB', border: 'rgba(37, 99, 235, 0.22)', glyph: '#FFFFFF' },
    'grid-outline': { bg: '#4F46E5', border: 'rgba(79, 70, 229, 0.22)', glyph: '#FFFFFF' },
    'brush-outline': { bg: '#EA580C', border: 'rgba(234, 88, 12, 0.22)', glyph: '#FFFFFF' },
    'color-palette-outline': { bg: '#6D28D9', border: 'rgba(109, 40, 217, 0.22)', glyph: '#FFFFFF' },
    'play-back-outline': { bg: '#0891B2', border: 'rgba(8, 145, 178, 0.22)', glyph: '#FFFFFF' },
    'analytics-outline': { bg: '#0D9488', border: 'rgba(13, 148, 136, 0.22)', glyph: '#FFFFFF' },
    'keypad-outline': { bg: '#4F46E5', border: 'rgba(79, 70, 229, 0.22)', glyph: '#FFFFFF' },
    'eye-off-outline': { bg: '#475569', border: 'rgba(71, 85, 105, 0.22)', glyph: '#FFFFFF' },
    'wifi-outline': { bg: '#059669', border: 'rgba(5, 150, 105, 0.22)', glyph: '#FFFFFF' },
    'cloud-download-outline': { bg: '#2563EB', border: 'rgba(37, 99, 235, 0.22)', glyph: '#FFFFFF' },
    'settings-outline': { bg: '#4F46E5', border: 'rgba(79, 70, 229, 0.22)', glyph: '#FFFFFF' },
    'person-remove-outline': { bg: '#E11D48', border: 'rgba(225, 29, 72, 0.22)', glyph: '#FFFFFF' },
    'list-outline': { bg: '#0D9488', border: 'rgba(13, 148, 136, 0.22)', glyph: '#FFFFFF' },
    'shield-checkmark-outline': { bg: '#6D28D9', border: 'rgba(109, 40, 217, 0.22)', glyph: '#FFFFFF' },
    'lock-closed-outline': { bg: '#E11D48', border: 'rgba(225, 29, 72, 0.22)', glyph: '#FFFFFF' },
    about: { bg: '#0F172A', border: 'rgba(15, 23, 42, 0.16)', glyph: '#FFFFFF' },
    'log-out-outline': { bg: '#DC2626', border: 'rgba(220, 38, 38, 0.22)', glyph: '#FFFFFF' },
  },
};

export function resolveSettingsRowIconTheme(
  iconKey: string | undefined,
  themeMode: 'dark' | 'light',
  fallback: SettingsVectorIconTheme,
): SettingsVectorIconTheme {
  if (!iconKey) return fallback;
  return SETTINGS_ROW_ICON_THEMES[themeMode][iconKey] ?? fallback;
}
