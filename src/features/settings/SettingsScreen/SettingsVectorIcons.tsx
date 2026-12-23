// =============================================================================
// FILE: src/features/settings/SettingsScreen/SettingsVectorIcons.tsx
//
// WHAT THIS FILE DOES:
//   Provides a bespoke, institutional fintech vector icon set (`react-native-svg`)
//   and curated satin-matte squircle tile palette for SettingsScreen rows.
//   Designed on a strict 24x24 optical grid with balanced stroke weights and
//   clean duotone/filled accents so every Settings icon looks crisp, high-craft,
//   and immediately scannable across Android & iOS (Light and Dark modes) with
//   zero extra font dependencies (100% OTA-safe on Store binaries #102 & #43).
// =============================================================================

import React, { memo } from 'react';
import Svg, { Circle, Line, Path, Polyline, Rect } from 'react-native-svg';
export {
  SETTINGS_ROW_ICON_THEMES,
  resolveSettingsRowIconTheme,
  type SettingsVectorIconTheme,
} from './settingsIconTheme';

export interface SettingsVectorIconProps {
  name?: string;
  size?: number;
  color?: string;
}

/**
 * Renders a precision 24x24 institutional SVG vector glyph for any Settings
 * row icon key. Returns `null` if the key is unrecognized so callers can
 * cleanly fall back to Ionicons.
 */
export const SettingsVectorIcon = memo(function SettingsVectorIcon({
  name,
  size = 18,
  color = '#FFFFFF',
}: SettingsVectorIconProps) {
  switch (name) {
    case 'person-add-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="9.5" cy="8" r="3.5" fill={color} fillOpacity={0.22} stroke={color} strokeWidth={1.9} />
          <Path
            d="M3.5 19.2c.6-3.1 3.1-5 6-5s5.4 1.9 6 5"
            stroke={color}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
          <Line x1="18.5" y1="8.5" x2="18.5" y2="14.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="15.5" y1="11.5" x2="21.5" y2="11.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );

    case 'person-circle-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="9" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={1.85} />
          <Circle cx="12" cy="9.2" r="2.8" fill={color} />
          <Path
            d="M7.2 18.2c1-2.2 2.7-3.4 4.8-3.4s3.8 1.2 4.8 3.4"
            stroke={color}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
        </Svg>
      );

    case 'calendar-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="3.5" y="5" width="17" height="15.5" rx="3" stroke={color} strokeWidth={1.85} />
          <Path d="M3.5 9.5h17V8a3 3 0 0 0-3-3h-11a3 3 0 0 0-3 3v1.5z" fill={color} fillOpacity={0.28} />
          <Line x1="3.5" y1="9.5" x2="20.5" y2="9.5" stroke={color} strokeWidth={1.7} />
          <Line x1="8" y1="3" x2="8" y2="6.2" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="16" y1="3" x2="16" y2="6.2" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Rect x="7.2" y="12.3" width="2.5" height="2.5" rx="0.7" fill={color} />
          <Rect x="10.8" y="12.3" width="2.5" height="2.5" rx="0.7" fill={color} />
          <Rect x="14.4" y="12.3" width="2.5" height="2.5" rx="0.7" fill={color} />
          <Rect x="7.2" y="15.8" width="2.5" height="2.5" rx="0.7" fill={color} fillOpacity={0.75} />
          <Rect x="10.8" y="15.8" width="2.5" height="2.5" rx="0.7" fill={color} fillOpacity={0.75} />
        </Svg>
      );

    case 'globe-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="8.75" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={1.85} />
          <Path
            d="M12 3.25c2.6 2.4 3.9 5.35 3.9 8.75s-1.3 6.35-3.9 8.75c-2.6-2.4-3.9-5.35-3.9-8.75S9.4 5.65 12 3.25z"
            stroke={color}
            strokeWidth={1.7}
          />
          <Line x1="3.6" y1="9.2" x2="20.4" y2="9.2" stroke={color} strokeWidth={1.65} />
          <Line x1="3.6" y1="14.8" x2="20.4" y2="14.8" stroke={color} strokeWidth={1.65} />
        </Svg>
      );

    case 'newspaper-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M5 4.5h11.5a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6.5A2.5 2.5 0 0 1 4 17.5V5.5a1 1 0 0 1 1-1z"
            fill={color}
            fillOpacity={0.14}
            stroke={color}
            strokeWidth={1.8}
          />
          <Path d="M18.5 8.5h1a1.5 1.5 0 0 1 1.5 1.5v7.5a2.5 2.5 0 0 1-2.5 2.5h-1" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Rect x="7.2" y="7.5" width="4.4" height="4" rx="0.9" fill={color} />
          <Line x1="13.5" y1="8.3" x2="15.8" y2="8.3" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
          <Line x1="13.5" y1="11.2" x2="15.8" y2="11.2" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
          <Line x1="7.2" y1="14.3" x2="15.8" y2="14.3" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
          <Line x1="7.2" y1="17" x2="13.2" y2="17" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
        </Svg>
      );

    case 'notifications-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 3.5a5.5 5.5 0 0 0-5.5 5.5v3.2c0 .9-.36 1.76-1 2.4l-.8.8a.9.9 0 0 0 .64 1.54h13.32a.9.9 0 0 0 .64-1.54l-.8-.8a3.4 3.4 0 0 1-1-2.4V9A5.5 5.5 0 0 0 12 3.5z"
            fill={color}
            fillOpacity={0.22}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
          <Path d="M9.7 19.2a2.4 2.4 0 0 0 4.6 0" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      );

    case 'document-text-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M7 3.5h7.2L18.5 7.8V18.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z"
            fill={color}
            fillOpacity={0.16}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
          <Polyline points="14,3.5 14,8 18.5,8" stroke={color} strokeWidth={1.75} strokeLinejoin="round" />
          <Line x1="8.5" y1="11.5" x2="15.5" y2="11.5" stroke={color} strokeWidth={1.75} strokeLinecap="round" />
          <Line x1="8.5" y1="14.5" x2="15.5" y2="14.5" stroke={color} strokeWidth={1.75} strokeLinecap="round" />
          <Line x1="8.5" y1="17.3" x2="12.5" y2="17.3" stroke={color} strokeWidth={1.75} strokeLinecap="round" />
        </Svg>
      );

    case 'moon-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M19.2 14.3A7.6 7.6 0 0 1 9.7 4.8a7.8 7.8 0 1 0 9.5 9.5z"
            fill={color}
            fillOpacity={0.26}
            stroke={color}
            strokeWidth={1.9}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'sunny-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="4.2" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.9} />
          <Line x1="12" y1="3" x2="12" y2="5.1" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="12" y1="18.9" x2="12" y2="21" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="3" y1="12" x2="5.1" y2="12" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="18.9" y1="12" x2="21" y2="12" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1="5.6" y1="5.6" x2="7.1" y2="7.1" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="16.9" y1="16.9" x2="18.4" y2="18.4" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="18.4" y1="5.6" x2="16.9" y2="7.1" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="7.1" y1="16.9" x2="5.6" y2="18.4" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      );

    case 'contrast-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="8.5" stroke={color} strokeWidth={1.9} />
          <Path d="M12 3.5a8.5 8.5 0 0 1 0 17V3.5z" fill={color} />
        </Svg>
      );

    case 'flash-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M13.3 2.8L5.6 13.1h5.6l-.9 8.1 8.1-10.4h-5.6l.5-8z"
            fill={color}
            fillOpacity={0.28}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'headset-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M4.5 13v-1.2a7.5 7.5 0 0 1 15 0V13" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Rect x="3.5" y="12" width="3.5" height="6" rx="1.75" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.8} />
          <Rect x="17" y="12" width="3.5" height="6" rx="1.75" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.8} />
          <Path d="M18.8 18v.6a2.4 2.4 0 0 1-2.4 2.4h-3" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      );

    case 'bug-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M9.2 6.8V5.5a2.8 2.8 0 0 1 5.6 0v1.3" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Rect x="7.2" y="7" width="9.6" height="12" rx="4.8" fill={color} fillOpacity={0.22} stroke={color} strokeWidth={1.85} />
          <Line x1="12" y1="10.5" x2="12" y2="18.8" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
          <Line x1="4" y1="10" x2="7.2" y2="10.8" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="3.5" y1="13.8" x2="7.2" y2="13.8" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="4.5" y1="17.5" x2="7.6" y2="16.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="20" y1="10" x2="16.8" y2="10.8" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="20.5" y1="13.8" x2="16.8" y2="13.8" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="19.5" y1="17.5" x2="16.4" y2="16.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      );

    case 'hardware-chip-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="6.5" y="6.5" width="11" height="11" rx="2.4" fill={color} fillOpacity={0.18} stroke={color} strokeWidth={1.85} />
          <Rect x="9.6" y="9.6" width="4.8" height="4.8" rx="1" fill={color} />
          <Line x1="9.5" y1="3.5" x2="9.5" y2="6.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="14.5" y1="3.5" x2="14.5" y2="6.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="9.5" y1="17.5" x2="9.5" y2="20.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="14.5" y1="17.5" x2="14.5" y2="20.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="3.5" y1="9.5" x2="6.5" y2="9.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="3.5" y1="14.5" x2="6.5" y2="14.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="17.5" y1="9.5" x2="20.5" y2="9.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="17.5" y1="14.5" x2="20.5" y2="14.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      );

    case 'help-circle-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="8.75" fill={color} fillOpacity={0.16} stroke={color} strokeWidth={1.85} />
          <Path
            d="M9.6 9.3a2.6 2.6 0 0 1 5 .85c0 1.65-2.6 2.1-2.6 3.55"
            stroke={color}
            strokeWidth={1.95}
            strokeLinecap="round"
          />
          <Circle cx="12" cy="17.1" r="1.15" fill={color} />
        </Svg>
      );

    case 'swap-horizontal-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M4.5 8.5h14.5" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
          <Polyline
            points="15,4.8 19.2,8.5 15,12.2"
            stroke={color}
            strokeWidth={1.95}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path d="M19.5 15.5H5" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
          <Polyline
            points="9,11.8 4.8,15.5 9,19.2"
            stroke={color}
            strokeWidth={1.95}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'briefcase-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M8.5 7V5.4A1.9 1.9 0 0 1 10.4 3.5h3.2a1.9 1.9 0 0 1 1.9 1.9V7"
            stroke={color}
            strokeWidth={1.85}
            strokeLinecap="round"
          />
          <Rect
            x="3.5"
            y="7"
            width="17"
            height="13"
            rx="2.8"
            fill={color}
            fillOpacity={0.18}
            stroke={color}
            strokeWidth={1.85}
          />
          <Path d="M3.5 12.2h17" stroke={color} strokeWidth={1.7} />
          <Rect x="10.4" y="10.8" width="3.2" height="2.8" rx="0.8" fill={color} />
        </Svg>
      );

    case 'stats-chart-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="4" y="12.5" width="3.6" height="7" rx="1.1" fill={color} fillOpacity={0.32} stroke={color} strokeWidth={1.75} />
          <Rect x="10.2" y="7.8" width="3.6" height="11.7" rx="1.1" fill={color} fillOpacity={0.45} stroke={color} strokeWidth={1.75} />
          <Rect x="16.4" y="4.5" width="3.6" height="15" rx="1.1" fill={color} stroke={color} strokeWidth={1.75} />
        </Svg>
      );

    case 'list-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="5.4" cy="7" r="1.45" fill={color} />
          <Line x1="9.2" y1="7" x2="19.5" y2="7" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Circle cx="5.4" cy="12" r="1.45" fill={color} />
          <Line x1="9.2" y1="12" x2="19.5" y2="12" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Circle cx="5.4" cy="17" r="1.45" fill={color} />
          <Line x1="9.2" y1="17" x2="16.2" y2="17" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );

    case 'trending-up-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polyline
            points="3.5,17 9.2,11.3 13.4,15.5 20.5,7.8"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Polyline
            points="15.2,7.8 20.5,7.8 20.5,13.1"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'time-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="8.75" fill={color} fillOpacity={0.16} stroke={color} strokeWidth={1.85} />
          <Polyline
            points="12,7.4 12,12.2 15.6,14.2"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'layers-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 4.2L3.8 8.7 12 13.2l8.2-4.5L12 4.2z"
            fill={color}
            fillOpacity={0.28}
            stroke={color}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Path
            d="M3.8 12.6L12 17.1l8.2-4.5"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M3.8 16.4L12 20.6l8.2-4.2"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'finger-print-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M6.2 10.6a6 6 0 0 1 11.6 0"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Path
            d="M8.6 11.8a3.5 3.5 0 0 1 6.8 0v2.4c0 2.3-.5 4.2-1.4 5.6"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Path
            d="M12 11.4v3.4c0 2.1-.6 3.9-1.7 5.3"
            stroke={color}
            strokeWidth={1.85}
            strokeLinecap="round"
          />
          <Path
            d="M8.8 14.8c-.2 1.7-.9 3.3-2 4.6"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Path
            d="M18 13.6c-.1 1.7-.4 3.3-1 4.7"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
        </Svg>
      );

    case 'shield-checkmark-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 3.2L5 6.1v5.3c0 4.6 3 8.5 7 9.7 4-1.2 7-5.1 7-9.7V6.1L12 3.2z"
            fill={color}
            fillOpacity={0.22}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
          <Polyline
            points="8.8,12.1 11.1,14.4 15.6,9.8"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'lock-closed-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"
            stroke={color}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
          <Rect
            x="5"
            y="10.5"
            width="14"
            height="10"
            rx="2.6"
            fill={color}
            fillOpacity={0.22}
            stroke={color}
            strokeWidth={1.85}
          />
          <Circle cx="12" cy="14.7" r="1.35" fill={color} />
          <Line x1="12" y1="15.8" x2="12" y2="17.8" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
        </Svg>
      );

    case 'help-buoy-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="8.6" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={1.85} />
          <Circle cx="12" cy="12" r="3.8" stroke={color} strokeWidth={1.85} />
          <Line x1="6.1" y1="6.1" x2="9.3" y2="9.3" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
          <Line x1="14.7" y1="14.7" x2="17.9" y2="17.9" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
          <Line x1="17.9" y1="6.1" x2="14.7" y2="9.3" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
          <Line x1="9.3" y1="14.7" x2="6.1" y2="17.9" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
        </Svg>
      );

    case 'chatbubble-ellipses-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 4.2c-4.7 0-8.4 3.2-8.4 7.3 0 1.9.8 3.6 2.2 4.9L4.7 20l4.1-1.3c1 .3 2.1.5 3.2.5 4.7 0 8.4-3.2 8.4-7.3s-3.7-7.7-8.4-7.7z"
            fill={color}
            fillOpacity={0.2}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
          <Circle cx="8.8" cy="11.7" r="1.1" fill={color} />
          <Circle cx="12" cy="11.7" r="1.1" fill={color} />
          <Circle cx="15.2" cy="11.7" r="1.1" fill={color} />
        </Svg>
      );

    case 'log-out-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M14.5 16.5v1.8A2.2 2.2 0 0 1 12.3 20.5H6.7a2.2 2.2 0 0 1-2.2-2.2V5.7a2.2 2.2 0 0 1 2.2-2.2h5.6a2.2 2.2 0 0 1 2.2 2.2v1.8"
            stroke={color}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
          <Polyline
            points="16.2,8.5 19.8,12 16.2,15.5"
            stroke={color}
            strokeWidth={1.95}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line x1="10" y1="12" x2="19.3" y2="12" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
        </Svg>
      );

    case 'eye-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M2.8 12c2.1-3.8 5.4-5.8 9.2-5.8s7.1 2 9.2 5.8c-2.1 3.8-5.4 5.8-9.2 5.8s-7.1-2-9.2-5.8z"
            fill={color}
            fillOpacity={0.16}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
          <Circle cx="12" cy="12" r="2.8" fill={color} />
        </Svg>
      );

    case 'eye-off-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4.2 8.7A11.8 11.8 0 0 0 2.8 12c2.1 3.8 5.4 5.8 9.2 5.8 1.5 0 2.9-.3 4.2-.9"
            stroke={color}
            strokeWidth={1.85}
            strokeLinecap="round"
          />
          <Path
            d="M9.6 6.4A9.8 9.8 0 0 1 12 6.2c3.8 0 7.1 2 9.2 5.8a12.3 12.3 0 0 1-2.2 2.9"
            stroke={color}
            strokeWidth={1.85}
            strokeLinecap="round"
          />
          <Line x1="4" y1="4" x2="20" y2="20" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
        </Svg>
      );

    case 'trophy-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M7 4.5h10v4.8a5 5 0 0 1-10 0V4.5z"
            fill={color}
            fillOpacity={0.22}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
          <Path d="M7 6.5H4.5a2 2 0 0 0 0 4H7" stroke={color} strokeWidth={1.75} strokeLinecap="round" />
          <Path d="M17 6.5h2.5a2 2 0 0 1 0 4H17" stroke={color} strokeWidth={1.75} strokeLinecap="round" />
          <Line x1="12" y1="14.3" x2="12" y2="18.8" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="8.2" y1="19.2" x2="15.8" y2="19.2" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );

    case 'wallet-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect
            x="3.5"
            y="6"
            width="17"
            height="12.5"
            rx="2.8"
            fill={color}
            fillOpacity={0.18}
            stroke={color}
            strokeWidth={1.85}
          />
          <Path d="M15.5 10.5h5v3.5h-5a1.75 1.75 0 0 1 0-3.5z" fill={color} fillOpacity={0.35} stroke={color} strokeWidth={1.7} />
          <Circle cx="16.2" cy="12.25" r="0.95" fill={color} />
        </Svg>
      );

    case 'key-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="8.2" cy="12" r="4" fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.85} />
          <Line x1="12.2" y1="12" x2="20.5" y2="12" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
          <Line x1="17" y1="12" x2="17" y2="15.4" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="20" y1="12" x2="20" y2="14.8" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      );

    case 'reader-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="4.5" y="3.8" width="15" height="16.4" rx="2.6" fill={color} fillOpacity={0.16} stroke={color} strokeWidth={1.85} />
          <Line x1="8.2" y1="8.5" x2="15.8" y2="8.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="8.2" y1="12" x2="15.8" y2="12" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Line x1="8.2" y1="15.5" x2="13" y2="15.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      );

    case 'server-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="4" y="4.5" width="16" height="6" rx="2" fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.8} />
          <Rect x="4" y="13.5" width="16" height="6" rx="2" fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.8} />
          <Circle cx="7.8" cy="7.5" r="1" fill={color} />
          <Circle cx="7.8" cy="16.5" r="1" fill={color} />
          <Line x1="11.2" y1="7.5" x2="16.5" y2="7.5" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
          <Line x1="11.2" y1="16.5" x2="16.5" y2="16.5" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
        </Svg>
      );

    case 'swap-vertical-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M8.5 19.5V5" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
          <Polyline points="4.8,9 8.5,4.8 12.2,9" stroke={color} strokeWidth={1.95} strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M15.5 4.5V19" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
          <Polyline points="11.8,15 15.5,19.2 19.2,15" stroke={color} strokeWidth={1.95} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );

    case 'pulse-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polyline
            points="3,13 7,13 9.5,6.2 13.5,18 16.5,11 21,11"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'hourglass-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Line x1="6.5" y1="4" x2="17.5" y2="4" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1="6.5" y1="20" x2="17.5" y2="20" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Path
            d="M7.5 4v3.2c0 1.8 1.8 3.6 4.5 4.8-2.7 1.2-4.5 3-4.5 4.8V20h9v-3.2c0-1.8-1.8-3.6-4.5-4.8 2.7-1.2 4.5-3 4.5-4.8V4"
            fill={color}
            fillOpacity={0.18}
            stroke={color}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'pie-chart-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12V3.5z"
            fill={color}
            fillOpacity={0.18}
            stroke={color}
            strokeWidth={1.85}
            strokeLinejoin="round"
          />
          <Path
            d="M14.2 3.8A8.4 8.4 0 0 1 20.2 9.8h-6v-6z"
            fill={color}
            fillOpacity={0.42}
            stroke={color}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'git-compare-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="6.8" cy="6.5" r="2.3" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.8} />
          <Circle cx="17.2" cy="17.5" r="2.3" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.8} />
          <Path d="M13 6.5h2.2a2 2 0 0 1 2 2v6.7" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
          <Polyline points="14.8,4.3 12.6,6.5 14.8,8.7" stroke={color} strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M11 17.5H8.8a2 2 0 0 1-2-2V8.8" stroke={color} strokeWidth={1.85} strokeLinecap="round" />
          <Polyline points="9.2,15.3 11.4,17.5 9.2,19.7" stroke={color} strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );

    case 'checkmark-done-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polyline points="3.5,12.8 7.2,16.5 15.2,7.8" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          <Polyline points="10.2,15.4 11.5,16.5 20.2,7.8" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );

    case 'information-circle-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="8.75" fill={color} fillOpacity={0.16} stroke={color} strokeWidth={1.85} />
          <Circle cx="12" cy="8.2" r="1.15" fill={color} />
          <Line x1="12" y1="11.2" x2="12" y2="16.6" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );

    case 'grid-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x="4" y="4" width="6.8" height="6.8" rx="1.6" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.8} />
          <Rect x="13.2" y="4" width="6.8" height="6.8" rx="1.6" fill={color} fillOpacity={0.16} stroke={color} strokeWidth={1.8} />
          <Rect x="4" y="13.2" width="6.8" height="6.8" rx="1.6" fill={color} fillOpacity={0.16} stroke={color} strokeWidth={1.8} />
          <Rect x="13.2" y="13.2" width="6.8" height="6.8" rx="1.6" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.8} />
        </Svg>
      );

    case 'brush-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M18.6 4.6a2.1 2.1 0 0 1 0 3l-7.2 7.2-3-3 7.2-7.2a2.1 2.1 0 0 1 3 0z"
            fill={color}
            fillOpacity={0.22}
            stroke={color}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Path
            d="M8.4 13.8c-1.8.4-3.1 1.7-3.4 3.6-.1.7-.6 1.3-1.2 1.6 1.6.7 3.7.7 5.2-.3 1.2-.8 1.9-2.2 1.8-3.6"
            fill={color}
            fillOpacity={0.32}
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'color-palette-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 3.6a8.4 8.4 0 1 0 0 16.8h1.2a2.1 2.1 0 0 0 1.6-3.4 1.8 1.8 0 0 1 1.4-2.9h1.4a2.8 2.8 0 0 0 2.8-2.8c0-4.3-3.8-7.7-8.4-7.7z"
            fill={color}
            fillOpacity={0.18}
            stroke={color}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Circle cx="8.2" cy="10.2" r="1.15" fill={color} />
          <Circle cx="11.6" cy="7.8" r="1.15" fill={color} />
          <Circle cx="15.4" cy="9.6" r="1.15" fill={color} />
          <Circle cx="8.6" cy="14.2" r="1.15" fill={color} />
        </Svg>
      );

    case 'play-back-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M11.6 7.4L5.2 12l6.4 4.6V7.4z"
            fill={color}
            fillOpacity={0.28}
            stroke={color}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <Path
            d="M19.2 7.4L12.8 12l6.4 4.6V7.4z"
            fill={color}
            fillOpacity={0.28}
            stroke={color}
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'analytics-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polyline points="4,16.5 9,11.5 13.5,14.5 20,7.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx="4" cy="16.5" r="1.5" fill={color} />
          <Circle cx="9" cy="11.5" r="1.5" fill={color} />
          <Circle cx="13.5" cy="14.5" r="1.5" fill={color} />
          <Circle cx="20" cy="7.5" r="1.5" fill={color} />
        </Svg>
      );

    case 'keypad-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="7" cy="6" r="1.55" fill={color} />
          <Circle cx="12" cy="6" r="1.55" fill={color} />
          <Circle cx="17" cy="6" r="1.55" fill={color} />
          <Circle cx="7" cy="11.2" r="1.55" fill={color} />
          <Circle cx="12" cy="11.2" r="1.55" fill={color} />
          <Circle cx="17" cy="11.2" r="1.55" fill={color} />
          <Circle cx="7" cy="16.4" r="1.55" fill={color} />
          <Circle cx="12" cy="16.4" r="1.55" fill={color} />
          <Circle cx="17" cy="16.4" r="1.55" fill={color} />
          <Circle cx="12" cy="20.4" r="1.3" fill={color} fillOpacity={0.75} />
        </Svg>
      );

    case 'wifi-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M3.6 9.6a12.4 12.4 0 0 1 16.8 0" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Path d="M6.8 13a8.2 8.2 0 0 1 10.4 0" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Path d="M9.8 16.2a4.2 4.2 0 0 1 4.4 0" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Circle cx="12" cy="19.2" r="1.3" fill={color} />
        </Svg>
      );

    case 'cloud-download-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M7.5 16.8H6.4a3.9 3.9 0 0 1-.5-7.8A5.4 5.4 0 0 1 16.4 7.5a4.2 4.2 0 0 1 1.2 8.3h-1.1"
            fill={color}
            fillOpacity={0.18}
            stroke={color}
            strokeWidth={1.85}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Line x1="12" y1="11.5" x2="12" y2="19.2" stroke={color} strokeWidth={1.95} strokeLinecap="round" />
          <Polyline points="9.2,16.5 12,19.4 14.8,16.5" stroke={color} strokeWidth={1.95} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );

    case 'settings-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="12" cy="12" r="3.2" fill={color} fillOpacity={0.28} stroke={color} strokeWidth={1.85} />
          <Path
            d="M19.4 13.5a7.6 7.6 0 0 0 .1-1.5 7.6 7.6 0 0 0-.1-1.5l1.9-1.4-1.8-3.2-2.2.9a7.4 7.4 0 0 0-2.6-1.5L14.3 3h-4.6l-.4 2.3a7.4 7.4 0 0 0-2.6 1.5l-2.2-.9-1.8 3.2 1.9 1.4a7.6 7.6 0 0 0-.1 1.5c0 .5 0 1 .1 1.5l-1.9 1.4 1.8 3.2 2.2-.9a7.4 7.4 0 0 0 2.6 1.5L9.7 21h4.6l.4-2.3a7.4 7.4 0 0 0 2.6-1.5l2.2.9 1.8-3.2-1.9-1.4z"
            stroke={color}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
        </Svg>
      );

    case 'person-remove-outline':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx="10" cy="7.5" r="3.4" fill={color} fillOpacity={0.22} stroke={color} strokeWidth={1.8} />
          <Path
            d="M3.8 18.8c.55-3.05 2.95-4.9 6.2-4.9 1.05 0 2.02.2 2.88.58"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <Circle
            cx="17.4"
            cy="16.6"
            r="4.1"
            fill={color}
            fillOpacity={0.2}
            stroke={color}
            strokeWidth={1.75}
          />
          <Line
            x1="15.5"
            y1="16.6"
            x2="19.3"
            y2="16.6"
            stroke={color}
            strokeWidth={1.9}
            strokeLinecap="round"
          />
        </Svg>
      );

    default:
      return null;
  }
});
