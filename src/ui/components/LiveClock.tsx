// =============================================================================
// FILE: src/ui/components/LiveClock.tsx
// PURPOSE: Self-contained live broker-time clock text component (`HH:MM:SS`).
// UI ROLE:
//   - Displays the current synchronized broker server time in 24-hour format
//     (`en-US`, `hour12: false`) with an optional trailing label (`suffix`).
//   - Isolates its 1-second `setInterval` state update inside this leaf
//     component so ticking the clock every second only re-renders this single
//     `Text` node rather than the surrounding screen or header.
// =============================================================================

// Import React and `useState` / `useEffect` hooks to drive the 1-second clock tick.
import React, { useState, useEffect } from 'react';

// Import React Native `StyleSheet`, `Text` primitive, and its style type.
import { StyleSheet, Text, TextStyle } from 'react-native';

// Import shared tabular-numerals preset so second ticks never jitter horizontally.
import { TABULAR_NUMS } from '../theme/typography';

// Import the broker server clock helper that computes the current offset-adjusted `Date`.
import { getBrokerTimeDate } from '../../utils/brokerTime';

// Import foreground lifecycle hook so the 1-second interval never runs in background.
import { useAppForeground } from '../../hooks/useAppForeground';
import { isAndroidKeyboardGlidePaused } from './androidKeyboardGlideState';

// Props accepted by the `LiveClock` leaf component.
interface LiveClockProps {
  // Optional typography / color style (or array of styles) applied to the clock `Text`.
  style?: TextStyle | TextStyle[];

  // Optional suffix appended after the `HH:MM:SS` time string (e.g. timezone or label).
  suffix?: string;
}

// Render a 24-hour broker clock that updates once per second without re-rendering parent views.
export function LiveClock({ style, suffix = '' }: LiveClockProps) {
  const appForeground = useAppForeground();

  // Hold the current broker `Date` object in local state, initialized synchronously on mount.
  const [time, setTime] = useState(getBrokerTimeDate);

  // Start a 1000ms interval timer only while foregrounded to refresh `time` with the latest broker server time.
  useEffect(() => {
    if (!appForeground) return;
    setTime(getBrokerTimeDate());

    // Tick every 1 second (1000ms), skipping commits while a drawer/keyboard glide is active.
    const timer = setInterval(() => {
      if (isAndroidKeyboardGlidePaused()) return;
      setTime(getBrokerTimeDate());
    }, 1000);

    // Clear the interval timer when backgrounded or unmounted to prevent background JS wakeups.
    return () => clearInterval(timer);
  }, [appForeground]);

  // Render the formatted 24-hour time string (`HH:MM:SS`) followed by the optional suffix.
  return (
    <Text style={[styles.tabular, style]}>
      {/* Format time as 24-hour `HH:MM:SS` */}
      {time.toLocaleTimeString('en-US', { hour12: false })}

      {/* Append a space and `suffix` when a non-empty suffix string is provided */}
      {suffix ? ` ${suffix}` : ''}
    </Text>
  );
}

const styles = StyleSheet.create({
  tabular: {
    fontVariant: TABULAR_NUMS,
  },
});
