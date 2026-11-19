// =============================================================================
// FILE: src/ui/components/SafeAreaTopSpacer.tsx
// PURPOSE: Lightweight vertical spacer view that reserves the exact height of
//   the device's top safe-area inset (status bar / notch / Dynamic Island).
// UI ROLE:
//   - Placed at the top of custom headerless screens so content starts cleanly
//     below the status bar, while guaranteeing at least `minHeight` pixels on
//     devices that report a 0px top inset.
// =============================================================================

// Import React Native `View` container and `ViewStyle` type.
import { View, ViewStyle } from 'react-native';

// Import `useSafeAreaInsets` to read the hardware top status-bar / notch height.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Props accepted by `SafeAreaTopSpacer`.
type SafeAreaTopSpacerProps = {
  // Optional minimum vertical height (in px) when `insets.top` is smaller (defaults to 0).
  minHeight?: number;

  // Optional style overrides (e.g., background color) applied to the spacer View.
  style?: ViewStyle;
};

// Render an empty View whose height is `Math.max(insets.top, minHeight)`.
export function SafeAreaTopSpacer({ minHeight = 0, style }: SafeAreaTopSpacerProps) {
  // Read the current device safe-area insets.
  const insets = useSafeAreaInsets();

  // Render the fixed-height top spacer bar.
  return <View style={[{ height: Math.max(insets.top, minHeight) }, style]} />;
}
