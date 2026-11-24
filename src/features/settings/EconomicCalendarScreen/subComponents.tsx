// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/subComponents.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Small visual badges used inside EconomicCalendarScreen rows:
// - PulseDot: A gently pulsing colored indicator shown on expanded event cards
//   (automatically pauses when the app moves to the background to save battery).
// - ImpactBadge: Renders a color-coded High / Medium / Low / Holiday pill or
//   compact dot.
// - CountryBadge: Renders a tiny two-letter country tag (e.g., US, EU, JP).
// =============================================================================

import React, { useEffect, useRef } from 'react';
import { Animated, AppState, Text, View } from 'react-native';
import type { ImpactLevel } from '../../../api/economicCalendar';
import { COUNTRY_COLORS, DEFAULT_COUNTRY_COLOR, IMPACT_CONFIG } from './eventHelpers';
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

// Compact two-letter country tag (e.g. "US", "EU", "JP") styled with the country's accent colors.
export function CountryBadge({ country }: { country: string }) {
  const cfg = COUNTRY_COLORS[country] || DEFAULT_COUNTRY_COLOR;

  return (
    <View style={{
      width: 22, height: 16, borderRadius: 3, alignItems: 'center', justifyContent: 'center',
      backgroundColor: cfg.bg, borderWidth: 1, borderColor: cfg.text + '30',
    }}>
      <Text style={{ color: cfg.text, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.2 }}>{cfg.abbr}</Text>
    </View>
  );
}
