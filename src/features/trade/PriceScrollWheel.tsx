// =============================================================================
// FILE: src/features/trade/PriceScrollWheel.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a native 3-row snapping vertical scroll wheel (like an iOS picker)
// for choosing exact tick-aligned prices (Entry, Stop Loss, Take Profit).
//
// HOW IT WORKS:
// - Renders a sliding window of +/- 50 ticks around the current price (via
//   `priceWheelRange`) and snaps every row to `PRICE_WHEEL_ROW_HEIGHT` (36px).
// - After each drag/momentum scroll settles, it silently re-centers the 101-row
//   window around the newly picked price so the user can keep scrolling as far
//   up or down as they want without hitting an artificial edge.
// - Also supports VoiceOver/TalkBack `increment` and `decrement` actions.
// =============================================================================

import React, { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { PRICE_WHEEL_ROW_HEIGHT, priceAtWheelOffset, priceWheelRange } from './priceWheel';
import { FONT_WEIGHT } from '../../ui/theme/typography';

// Props configuring the wheel's current price, tick increment, bounds, and change callbacks.
type Props = {
  value: number; step: number; decimals: number; min?: number; max?: number; label: string;
  textStyle?: StyleProp<TextStyle>; selectionStyle?: StyleProp<ViewStyle>; children?: React.ReactNode;
  onChange: (value: number) => void; onScrollStart: () => void;
};

// Snapping 3-row vertical price picker that re-centers after each scroll gesture for infinite range.
/** A native snapping wheel. Scrolling edits the draft; the popup owns OK/Cancel. */
export function PriceScrollWheel(props: Props) {
  // Keep latest props and active tick window in refs so scroll callbacks never read stale values.
  const latest = useRef(props); latest.current = props;
  const [range, setRange] = useState(() => priceWheelRange(props.value, props.step, props.decimals, props.min, props.max));
  const rangeRef = useRef(range);
  const [selected, setSelected] = useState(range?.index ?? 0);
  const scroll = useRef<ScrollView>(null);
  const scrolling = useRef(false);
  const emitted = useRef(props.value);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cancels any pending post-drag settle delay if momentum starts or the component unmounts.
  const clearSettle = () => { if (settleTimer.current) clearTimeout(settleTimer.current); settleTimer.current = null; };

  // Rebuilds the +/-50-tick window centered on `value` and jumps silently to the middle row.
  const reset = (value: number) => {
    const p = latest.current;
    const next = priceWheelRange(value, p.step, p.decimals, p.min, p.max);
    rangeRef.current = next; setRange(next); setSelected(next?.index ?? 0);
    scroll.current?.scrollTo({ y: (next?.index ?? 0) * PRICE_WHEEL_ROW_HEIGHT, animated: false });
  };

  // Re-center the wheel whenever the parent changes value, tick step, decimals, or bounds externally.
  useEffect(() => {
    const current = rangeRef.current;
    if (props.value === emitted.current && current?.step === props.step && current?.digits === props.decimals
      && current?.min === props.min && current?.max === props.max) return;

    clearSettle(); scrolling.current = false; emitted.current = props.value; reset(props.value);
  }, [props.value, props.step, props.decimals, props.min, props.max]);

  // Clean up any pending settle timer on unmount.
  useEffect(() => () => { clearSettle(); scrolling.current = false; }, []);

  // Translates the live vertical scroll offset into a tick-aligned price and emits changes.
  const update = (offset: number) => {
    if (!scrolling.current || !rangeRef.current) return;
    const next = priceAtWheelOffset(rangeRef.current, offset);
    setSelected(next.index);
    if (next.value === emitted.current) return;
    emitted.current = next.value;
    latest.current.onChange(next.value);
  };

  // Finalizes the gesture at the resting offset and silently re-centers the tick window around it.
  const settle = (offset: number) => {
    if (!scrolling.current) return;
    clearSettle(); update(offset); scrolling.current = false;

    // Recenter after each gesture so repeated scrolls have no artificial range limit.
    reset(emitted.current);
  };

  // Schedules a brief settle delay on finger lift in case momentum scrolling does not follow.
  const endDrag = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.y;
    update(offset); clearSettle();
    settleTimer.current = setTimeout(() => settle(offset), 150);
  };

  // Render the 3-row clipping viewport, snapping scroll list, and centered selection highlight rails.
  return <View style={styles.viewport} accessibilityRole="adjustable" accessibilityLabel={props.label}
    accessibilityHint="Scroll up or down to select a price"

    // Preserve the decimal price without sending it to Fabric's integer fields.
    accessibilityValue={{ text: String(props.value) }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={event => {
      const direction = event.nativeEvent.actionName === 'increment' ? 1 : event.nativeEvent.actionName === 'decrement' ? -1 : 0;
      if (!direction) return;
      const p = latest.current;
      const current = priceWheelRange(p.value, p.step, p.decimals, p.min, p.max);
      if (!current) return;
      p.onScrollStart();
      const next = priceAtWheelOffset(current, (current.index + direction) * PRICE_WHEEL_ROW_HEIGHT).value;
      emitted.current = next; p.onChange(next); reset(next);
    }}>
    <ScrollView ref={scroll} style={styles.scroll} contentContainerStyle={styles.content}
      contentOffset={{ x: 0, y: (range?.index ?? 0) * PRICE_WHEEL_ROW_HEIGHT }}
      showsVerticalScrollIndicator={false} bounces={false} overScrollMode="never" nestedScrollEnabled
      snapToInterval={PRICE_WHEEL_ROW_HEIGHT} decelerationRate="fast" scrollEventThrottle={16}
      keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'} keyboardDismissMode="on-drag" scrollEnabled={Boolean(range)}
      onLayout={() => { if (!scrolling.current) scroll.current?.scrollTo({ y: (rangeRef.current?.index ?? 0) * PRICE_WHEEL_ROW_HEIGHT, animated: false }); }}
      onScrollBeginDrag={() => { clearSettle(); scrolling.current = true; latest.current.onScrollStart(); }}
      onScroll={event => update(event.nativeEvent.contentOffset.y)} onScrollEndDrag={endDrag}
      onMomentumScrollBegin={clearSettle} onMomentumScrollEnd={event => settle(event.nativeEvent.contentOffset.y)}>
      {range ? Array.from({ length: range.last - range.first + 1 }, (_, index) =>
        <View key={index} style={styles.row}>
          {index === selected && props.children ? props.children
            : <Text style={[props.textStyle, index === selected && styles.selected]} maxFontSizeMultiplier={1.4}>
              {Number(((range.first + index) * range.step).toFixed(range.digits)).toFixed(range.digits)}
            </Text>}
        </View>) : <View style={styles.row}>{props.children}</View>}
    </ScrollView>
    <View pointerEvents="none" style={[styles.selection, props.selectionStyle]} />
  </View>;
}

// Fixed 3-row viewport geometry and centered highlight indicator lines.
const styles = StyleSheet.create({
  viewport: { height: PRICE_WHEEL_ROW_HEIGHT * 3, width: '100%', overflow: 'hidden' },
  scroll: { flex: 1 },
  content: { paddingVertical: PRICE_WHEEL_ROW_HEIGHT },
  row: { height: PRICE_WHEEL_ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  selected: { fontWeight: FONT_WEIGHT.uiSemibold },
  selection: { position: 'absolute', top: PRICE_WHEEL_ROW_HEIGHT, left: '10%', right: '10%',
    height: PRICE_WHEEL_ROW_HEIGHT, borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#94A3B8' },
});
