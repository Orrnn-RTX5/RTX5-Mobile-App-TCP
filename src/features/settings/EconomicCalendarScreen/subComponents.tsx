// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/subComponents.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Small visual badges used inside EconomicCalendarScreen rows:
// - PulseDot: A gently pulsing colored indicator shown on expanded event cards
//   (automatically pauses when the app moves to the background to save battery).
// - ImpactBadge: Renders a color-coded High / Medium / Low / Holiday pill or
//   compact dot.
// - ImpactSignalBars: A compact three-bar volatility meter (and a holiday dot).
// - CountryBadge: Renders a tiny two-letter country tag (e.g., US, EU, JP).
// =============================================================================

import React, { useEffect, useRef } from 'react';
import { Animated, AppState, Text, View } from 'react-native';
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
      <Animated.View style={{ position: 'absolute', width: size * 2.2, height: size * 2.2, borderRadius: 99, backgroundColor: color, opacity: 0.2, transform: [{ scale: pulse }] }} />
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
      <Text style={{ color: config.color, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.4 }}>{config.label.toUpperCase()}</Text>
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

// Accent color for each impact level's lit signal bars.
const SIGNAL_COLORS: Record<Exclude<ImpactLevel, 'holiday'>, string> = {
  high: '#EF4444',
  medium: '#F59E0B',
  low: '#10B981',
};

// Institutional three-bar volatility meter; holidays show a single muted dot.
export function ImpactSignalBars({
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
    const dotColor = holidayColor ?? '#8B5CF6';
    return (
      <View
        accessibilityLabel="Holiday"
        style={{
          width: 14, height: 14, borderRadius: 7,
          backgroundColor: isDark ? 'rgba(148,163,184,0.16)' : 'rgba(100,116,139,0.12)',
          alignItems: 'center', justifyContent: 'center',
        }}
      >
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotColor }} />
      </View>
    );
  }

  const activeCount = SIGNAL_ACTIVE_COUNT[impact];
  const activeColor = impact === 'low' && lowColor ? lowColor : SIGNAL_COLORS[impact];
  const inactiveColor = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.11)';

  return (
    <View
      accessibilityLabel={`${impact} impact`}
      style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 11 }}
    >
      {SIGNAL_BAR_HEIGHTS.map((height, index) => (
        <View
          key={height}
          style={{
            width: 3,
            height,
            borderRadius: 1.5,
            backgroundColor: index < activeCount ? activeColor : inactiveColor,
          }}
        />
      ))}
    </View>
  );
}

// Compact two-letter country tag (e.g. "US", "EU", "JP") styled in RTX5's cohesive neutral palette.
export function CountryBadge({ country, isDark = true }: { country: string; isDark?: boolean }) {
  const known = COUNTRY_COLORS[country];
  const fallbackAbbr = (country || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 2) || '--';
  const abbr = known ? known.abbr : fallbackAbbr;

  return (
    <View style={{
      width: 26,
      height: 18,
      borderRadius: 5,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F8',
      borderWidth: 0.75,
      borderColor: isDark ? 'rgba(255,255,255,0.12)' : '#DCE3EE',
    }}>
      <Text
        style={{
          color: isDark ? 'rgba(255,255,255,0.86)' : '#1F2937',
          fontSize: FONT_SIZE.micro,
          fontWeight: FONT_WEIGHT.semibold,
          letterSpacing: 0.4,
        }}
      >
        {abbr}
      </Text>
    </View>
  );
}
