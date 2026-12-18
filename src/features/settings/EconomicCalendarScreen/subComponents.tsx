// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/subComponents.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Visual primitives used inside EconomicCalendarScreen rows and detail panels:
// - PulseDot: Gently pulsing live severity dot on expanded event trays
//   (automatically pauses in the background to save battery).
// - ImpactBadge: Color-coded High / Medium / Low / Holiday pill or dot.
// - ImpactSignalBars: Institutional three-bar volatility meter (and holiday dot).
// - CountryBadge: Crisp vector (`react-native-svg`) 26×18 national flags for
//   major global economies, with a refined neutral monogram fallback.
// =============================================================================

import React, { memo, useEffect, useRef } from 'react';
import { Animated, AppState, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path, Polygon, Rect } from 'react-native-svg';
import type { ImpactLevel } from '../../../api/economicCalendar';
import { COUNTRY_COLORS, IMPACT_CONFIG } from './eventHelpers';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Animated glowing dot used on expanded event cards; pauses automatically when inactive or backgrounded.
export function PulseDot({ color, size = 6, active = true }: { color: string; size?: number; active?: boolean }) {
  const pulse = useRef(new Animated.Value(1)).current;

  // Start the native-driven pulse loop only while the row is expanded and the app is in the foreground.
  useEffect(() => {
    if (!active) { pulse.setValue(1); return; }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.6, duration: 1200, useNativeDriver: true, isInteraction: false }),
        Animated.timing(pulse, { toValue: 1, duration: 1200, useNativeDriver: true, isInteraction: false }),
      ])
    );

    const syncVisibility = (state: string) => {
      loop.stop();
      pulse.setValue(1);
      if (state === 'active') { loop.reset(); loop.start(); }
    };

    syncVisibility(AppState.currentState);
    const subscription = AppState.addEventListener('change', syncVisibility);

    return () => { subscription.remove(); loop.stop(); };
  }, [active, pulse]);

  return (
    <View style={{ width: size * 2.6, height: size * 2.6, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: size * 2.2, height: size * 2.2, borderRadius: 99, backgroundColor: color, opacity: 0.22, transform: [{ scale: pulse }] }} />
      <View style={{ width: size, height: size, borderRadius: 99, backgroundColor: color }} />
    </View>
  );
}

// Displays an impact severity indicator (either a compact colored dot or a labeled pill).
export function ImpactBadge({ impact, compact }: { impact: ImpactLevel; compact?: boolean }) {
  const config = IMPACT_CONFIG[impact];
  if (compact) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', width: 18 }}>
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: config.color + '30', alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: config.color }} />
        </View>
      </View>
    );
  }

  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 6,
      paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6,
      backgroundColor: config.color + '15',
    }}>
      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: config.color + '30', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: config.color }} />
      </View>
      <Text maxFontSizeMultiplier={1.25} style={{ color: config.color, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 }}>{config.label.toUpperCase()}</Text>
    </View>
  );
}

// Bar heights for the three-step volatility signal meter, shortest to tallest.
const SIGNAL_BAR_HEIGHTS = [5, 8, 11] as const;

// How many of the three signal bars light up for each impact level.
const SIGNAL_ACTIVE_COUNT: Record<Exclude<ImpactLevel, 'holiday'>, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

// Accent color for each impact level's lit signal bars (theme-calibrated for crisp Light & Dark contrast).
const SIGNAL_COLORS_DARK: Record<Exclude<ImpactLevel, 'holiday'>, string> = {
  high: '#EF4444',
  medium: '#F59E0B',
  low: '#10B981',
};

const SIGNAL_COLORS_LIGHT: Record<Exclude<ImpactLevel, 'holiday'>, string> = {
  high: '#DC2626',
  medium: '#D97706',
  low: '#2563EB',
};

// Institutional three-bar volatility meter; holidays show a single muted dot.
export const ImpactSignalBars = memo(function ImpactSignalBars({
  impact,
  isDark,
  lowColor,
  holidayColor,
}: {
  impact: ImpactLevel;
  isDark: boolean;
  lowColor?: string;
  holidayColor?: string;
}) {
  if (impact === 'holiday') {
    const dotColor = holidayColor ?? (isDark ? '#8B5CF6' : '#64748B');
    return (
      <View
        accessibilityLabel="Holiday"
        style={{
          width: 12, height: 12, borderRadius: 6,
          backgroundColor: isDark ? 'rgba(148,163,184,0.16)' : '#EEF2F7',
          alignItems: 'center', justifyContent: 'center',
        }}
      >
        <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: dotColor }} />
      </View>
    );
  }

  const activeCount = SIGNAL_ACTIVE_COUNT[impact];
  const palette = isDark ? SIGNAL_COLORS_DARK : SIGNAL_COLORS_LIGHT;
  const activeColor = impact === 'low' && lowColor ? lowColor : palette[impact];
  const inactiveColor = isDark ? 'rgba(255,255,255,0.14)' : '#DCE3EE';

  return (
    <View
      accessibilityLabel={`${impact} impact`}
      style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 11 }}
    >
      {SIGNAL_BAR_HEIGHTS.map((height, index) => (
        <View
          key={height}
          style={{
            width: 2.75,
            height,
            borderRadius: 1.5,
            backgroundColor: index < activeCount ? activeColor : inactiveColor,
          }}
        />
      ))}
    </View>
  );
});

// Cache immutable ReactElement descriptions for each country flag SVG so every
// calendar row sharing a country code reuses one element instead of rebuilding
// 3-15 SVG element nodes per mounted row batch.
const flagSvgElementCache = new Map<string, React.ReactElement | null>();

// Renders crisp 26×18 vector national flags for major economies so Light & Dark
// calendars carry unmistakable institutional visual identity on every platform.
function renderFlagSvg(abbr: string): React.ReactElement | null {
  if (flagSvgElementCache.has(abbr)) {
    return flagSvgElementCache.get(abbr) ?? null;
  }
  const element = buildFlagSvg(abbr);
  flagSvgElementCache.set(abbr, element);
  return element;
}

function buildFlagSvg(abbr: string): React.ReactElement | null {
  switch (abbr) {
    case 'US':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#FFFFFF" />
          <Rect y="0" width="26" height="2" fill="#C81E32" />
          <Rect y="4" width="26" height="2" fill="#C81E32" />
          <Rect y="8" width="26" height="2" fill="#C81E32" />
          <Rect y="12" width="26" height="2" fill="#C81E32" />
          <Rect y="16" width="26" height="2" fill="#C81E32" />
          <Rect width="11.5" height="10" fill="#1D3566" />
          <G fill="#FFFFFF">
            <Circle cx="2.5" cy="2.3" r="0.65" />
            <Circle cx="5.7" cy="2.3" r="0.65" />
            <Circle cx="8.9" cy="2.3" r="0.65" />
            <Circle cx="4.1" cy="5.0" r="0.65" />
            <Circle cx="7.3" cy="5.0" r="0.65" />
            <Circle cx="2.5" cy="7.7" r="0.65" />
            <Circle cx="5.7" cy="7.7" r="0.65" />
            <Circle cx="8.9" cy="7.7" r="0.65" />
          </G>
        </Svg>
      );
    case 'UK':
    case 'GB':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#012169" />
          <Path d="M0 0 L26 18 M26 0 L0 18" stroke="#FFFFFF" strokeWidth="3.4" />
          <Path d="M0 0 L26 18 M26 0 L0 18" stroke="#C8102E" strokeWidth="1.6" />
          <Path d="M13 0 V18 M0 9 H26" stroke="#FFFFFF" strokeWidth="5.2" />
          <Path d="M13 0 V18 M0 9 H26" stroke="#C8102E" strokeWidth="3" />
        </Svg>
      );
    case 'EU':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#003399" />
          <G fill="#FFCC00">
            <Circle cx="13" cy="3.6" r="0.85" />
            <Circle cx="15.7" cy="4.3" r="0.85" />
            <Circle cx="17.7" cy="6.3" r="0.85" />
            <Circle cx="18.4" cy="9" r="0.85" />
            <Circle cx="17.7" cy="11.7" r="0.85" />
            <Circle cx="15.7" cy="13.7" r="0.85" />
            <Circle cx="13" cy="14.4" r="0.85" />
            <Circle cx="10.3" cy="13.7" r="0.85" />
            <Circle cx="8.3" cy="11.7" r="0.85" />
            <Circle cx="7.6" cy="9" r="0.85" />
            <Circle cx="8.3" cy="6.3" r="0.85" />
            <Circle cx="10.3" cy="4.3" r="0.85" />
          </G>
        </Svg>
      );
    case 'JP':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#FFFFFF" />
          <Circle cx="13" cy="9" r="4.8" fill="#BC002D" />
        </Svg>
      );
    case 'AU':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#012169" />
          <Path d="M0 0 L12 8 M12 0 L0 8" stroke="#FFFFFF" strokeWidth="1.6" />
          <Path d="M0 0 L12 8 M12 0 L0 8" stroke="#C8102E" strokeWidth="0.7" />
          <Path d="M6 0 V8 M0 4 H12" stroke="#FFFFFF" strokeWidth="2.6" />
          <Path d="M6 0 V8 M0 4 H12" stroke="#C8102E" strokeWidth="1.4" />
          <G fill="#FFFFFF">
            <Circle cx="6" cy="13.2" r="1.45" />
            <Circle cx="19.5" cy="4.5" r="0.9" />
            <Circle cx="17.2" cy="8.4" r="0.9" />
            <Circle cx="21.8" cy="7.8" r="0.9" />
            <Circle cx="19.5" cy="13.6" r="1.0" />
            <Circle cx="21.4" cy="10.8" r="0.65" />
          </G>
        </Svg>
      );
    case 'NZ':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#00247D" />
          <Path d="M0 0 L12 8 M12 0 L0 8" stroke="#FFFFFF" strokeWidth="1.6" />
          <Path d="M0 0 L12 8 M12 0 L0 8" stroke="#CC142B" strokeWidth="0.7" />
          <Path d="M6 0 V8 M0 4 H12" stroke="#FFFFFF" strokeWidth="2.6" />
          <Path d="M6 0 V8 M0 4 H12" stroke="#CC142B" strokeWidth="1.4" />
          <G stroke="#FFFFFF" strokeWidth="0.55" fill="#CC142B">
            <Circle cx="19.5" cy="4.2" r="1.05" />
            <Circle cx="17.1" cy="8.4" r="1.0" />
            <Circle cx="21.9" cy="7.9" r="1.0" />
            <Circle cx="19.5" cy="13.8" r="1.15" />
          </G>
        </Svg>
      );
    case 'CA':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#FFFFFF" />
          <Rect x="0" width="6.5" height="18" fill="#D80621" />
          <Rect x="19.5" width="6.5" height="18" fill="#D80621" />
          <Polygon
            points="13,4.2 14.1,6.8 16.4,6.4 15.1,8.8 16.6,9.8 14.5,11.1 13.5,10.9 13.5,13.8 12.5,13.8 12.5,10.9 11.5,11.1 9.4,9.8 10.9,8.8 9.6,6.4 11.9,6.8"
            fill="#D80621"
          />
        </Svg>
      );
    case 'CH':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#D52B1E" />
          <Rect x="11.2" y="4.2" width="3.6" height="9.6" rx="0.4" fill="#FFFFFF" />
          <Rect x="8.2" y="7.2" width="9.6" height="3.6" rx="0.4" fill="#FFFFFF" />
        </Svg>
      );
    case 'CN':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#DE2910" />
          <Circle cx="5.2" cy="5.4" r="2.0" fill="#FFDE00" />
          <G fill="#FFDE00">
            <Circle cx="9.2" cy="3.0" r="0.7" />
            <Circle cx="10.4" cy="4.8" r="0.7" />
            <Circle cx="10.3" cy="7.0" r="0.7" />
            <Circle cx="9.0" cy="8.6" r="0.7" />
          </G>
        </Svg>
      );
    case 'DE':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect y="0" width="26" height="6" fill="#18181B" />
          <Rect y="6" width="26" height="6" fill="#DD0000" />
          <Rect y="12" width="26" height="6" fill="#FFCE00" />
        </Svg>
      );
    case 'FR':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect x="0" width="8.7" height="18" fill="#002395" />
          <Rect x="8.7" width="8.6" height="18" fill="#FFFFFF" />
          <Rect x="17.3" width="8.7" height="18" fill="#ED2939" />
        </Svg>
      );
    case 'IT':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect x="0" width="8.7" height="18" fill="#009246" />
          <Rect x="8.7" width="8.6" height="18" fill="#FFFFFF" />
          <Rect x="17.3" width="8.7" height="18" fill="#CE2B37" />
        </Svg>
      );
    case 'ES':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect y="0" width="26" height="4.5" fill="#AA151B" />
          <Rect y="4.5" width="26" height="9" fill="#F1BF00" />
          <Rect y="13.5" width="26" height="4.5" fill="#AA151B" />
        </Svg>
      );
    case 'SE':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#006AA7" />
          <Rect x="7.5" y="0" width="3.6" height="18" fill="#FECC00" />
          <Rect x="0" y="7.2" width="26" height="3.6" fill="#FECC00" />
        </Svg>
      );
    case 'NO':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#BA0C2F" />
          <Rect x="7" y="0" width="4.4" height="18" fill="#FFFFFF" />
          <Rect x="0" y="6.8" width="26" height="4.4" fill="#FFFFFF" />
          <Rect x="8.1" y="0" width="2.2" height="18" fill="#00205B" />
          <Rect x="0" y="7.9" width="26" height="2.2" fill="#00205B" />
        </Svg>
      );
    case 'IN':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect y="0" width="26" height="6" fill="#FF9933" />
          <Rect y="6" width="26" height="6" fill="#FFFFFF" />
          <Rect y="12" width="26" height="6" fill="#138808" />
          <Circle cx="13" cy="9" r="2.1" stroke="#000080" strokeWidth="0.9" fill="none" />
        </Svg>
      );
    case 'SG':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect y="0" width="26" height="9" fill="#EF3340" />
          <Rect y="9" width="26" height="9" fill="#FFFFFF" />
          <Circle cx="6.2" cy="4.5" r="2.6" fill="#FFFFFF" />
          <Circle cx="7.4" cy="4.5" r="2.2" fill="#EF3340" />
          <G fill="#FFFFFF">
            <Circle cx="9.2" cy="3.4" r="0.55" />
            <Circle cx="10.4" cy="4.6" r="0.55" />
            <Circle cx="9.2" cy="5.8" r="0.55" />
          </G>
        </Svg>
      );
    case 'HK':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#DE2910" />
          <G fill="#FFFFFF">
            <Circle cx="13" cy="6.4" r="1.7" />
            <Circle cx="15.4" cy="8.2" r="1.7" />
            <Circle cx="14.5" cy="11.0" r="1.7" />
            <Circle cx="11.5" cy="11.0" r="1.7" />
            <Circle cx="10.6" cy="8.2" r="1.7" />
          </G>
          <Circle cx="13" cy="9" r="1.1" fill="#DE2910" />
        </Svg>
      );
    case 'KR':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#FFFFFF" />
          <Circle cx="13" cy="9" r="4.2" fill="#0047A0" />
          <Path d="M8.8 9 A4.2 4.2 0 0 1 17.2 9 A2.1 2.1 0 0 1 13 9 A2.1 2.1 0 0 0 8.8 9 Z" fill="#CD2E3A" />
          <Path d="M4.2 4.2 L6.8 6.8 M19.2 6.8 L21.8 4.2 M4.2 13.8 L6.8 11.2 M19.2 11.2 L21.8 13.8" stroke="#18181B" strokeWidth="1.2" />
        </Svg>
      );
    case 'MX':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect x="0" width="8.7" height="18" fill="#006847" />
          <Rect x="8.7" width="8.6" height="18" fill="#FFFFFF" />
          <Rect x="17.3" width="8.7" height="18" fill="#CE1126" />
          <Circle cx="13" cy="9" r="1.9" fill="#8B5A2B" />
        </Svg>
      );
    case 'BR':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#009C3B" />
          <Polygon points="13,2.4 23.2,9 13,15.6 2.8,9" fill="#FFDF00" />
          <Circle cx="13" cy="9" r="3.4" fill="#002776" />
          <Path d="M9.9 8.4 Q13 7.4 16.2 9.4" stroke="#FFFFFF" strokeWidth="0.9" fill="none" />
        </Svg>
      );
    case 'ZA':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect y="0" width="26" height="9" fill="#E03C31" />
          <Rect y="9" width="26" height="9" fill="#001489" />
          <Path d="M0 0 L11 9 L0 18 M10 9 H26" stroke="#FFFFFF" strokeWidth="4.6" fill="none" />
          <Path d="M0 0 L11 9 L0 18 M10 9 H26" stroke="#007A4D" strokeWidth="2.8" fill="none" />
          <Polygon points="0,2.5 7.2,9 0,15.5" fill="#18181B" stroke="#FFB612" strokeWidth="1" />
        </Svg>
      );
    case 'TR':
      return (
        <Svg width={26} height={18} viewBox="0 0 26 18">
          <Rect width="26" height="18" fill="#E30A17" />
          <Circle cx="10.8" cy="9" r="4.1" fill="#FFFFFF" />
          <Circle cx="12.1" cy="9" r="3.2" fill="#E30A17" />
          <Circle cx="16.2" cy="9" r="1.3" fill="#FFFFFF" />
        </Svg>
      );
    default:
      return null;
  }
}

// Crisp 26×18 vector national flag badge (with clean monogram fallback for unknown locales).
export const CountryBadge = memo(function CountryBadge({
  country,
  isDark = true,
}: {
  country: string;
  isDark?: boolean;
}) {
  const known = COUNTRY_COLORS[country];
  const fallbackAbbr = (country || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2) || '--';
  const abbr = known ? known.abbr : fallbackAbbr;
  const flag = renderFlagSvg(abbr);

  if (flag) {
    return (
      <View
        accessible={false}
        style={{
          width: 26,
          height: 18,
          borderRadius: 4,
          overflow: 'hidden',
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.12)',
          backgroundColor: isDark ? '#1E2028' : '#F1F5F9',
        }}
      >
        {flag}
      </View>
    );
  }

  return (
    <View
      style={{
        width: 26,
        height: 18,
        borderRadius: 4,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#EEF2F7',
      }}
    >
      <Text
        maxFontSizeMultiplier={1.2}
        style={{
          color: isDark ? 'rgba(255,255,255,0.86)' : '#334155',
          fontSize: FONT_SIZE.micro,
          fontWeight: FONT_WEIGHT.semibold,
          letterSpacing: 0.35,
        }}
      >
        {abbr}
      </Text>
    </View>
  );
});
