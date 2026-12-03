// =============================================================================
// FILE: DraggableChartMetaOverlay.tsx
//
// A small card that floats over the chart and shows label / value pairs, for example the OHLC
// values of a candle (O = open, H = high, L = low, C = close price). The user can drag the card
// with a finger to any place inside the chart; it always stays fully inside the chart area. The
// values are green-ish when the candle went up and red-ish when it went down (colors from props).
// Note: the chart screen does not show this card at the moment. The OHLC values now appear in the
// symbol header row, and a source test checks that this card is not placed on the chart screen.
// Styles come from ChartScreen.styles.ts; sizes and the edge clamp come from
// ChartScreen.constants.ts.
// =============================================================================

// Imports: React, React Native parts (PanResponder handles finger drags), some types, the chart
// screen styles, and the size constants plus the edge clamp helper.
import React, {  } from 'react';
import { PanResponder, Text, View } from 'react-native';

// Type imports. Only the tap menu bounds type is used in this file.
import {
  type ChartTapMenuBounds,
} from './ChartTapRadialMenu';
import {
  type TradeVolumeBounds,
} from '../../../utils/tradeVolume';
import {
  type ChartTimeRange,
} from '../timeRangePresets';
import {
  type FooterLotPickerMode,
} from '../chartTradeInteractionUtils';
import { makeStyles } from "../ChartScreen.styles";
import { ChartTapMenuViewport, CHART_META_FALLBACK_WIDTH, CHART_META_FALLBACK_HEIGHT, CHART_META_DEFAULT_LEFT, CHART_META_DEFAULT_TOP, clampOverlayOffset } from "../ChartScreen.constants";


/**
 * Draggable info card over the chart. "bounds" is the chart area size (the "viewport" size is used
 * when bounds are not measured yet), "items" are the label / value pairs, "isUp" picks the up or
 * down color.
 */
export function DraggableChartMetaOverlay({
  visible,
  bounds,
  viewport,
  items,
  isUp,
  upColor,
  downColor,
  styles,
}: {
  visible: boolean;
  bounds: ChartTapMenuBounds;
  viewport: ChartTapMenuViewport;
  items: Array<{ label: string; value: string }>;
  isUp: boolean;
  upColor: string;
  downColor: string;
  styles: ReturnType<typeof makeStyles>;
}) {
  // useState = a value the component remembers; changing it redraws. Here: the card's measured
  // size, starting with a fallback size until the first measure.
  const [cardSize, setCardSize] = React.useState({
    width: CHART_META_FALLBACK_WIDTH,
    height: CHART_META_FALLBACK_HEIGHT,
  });

  // The card's current place (left and top), starting at the default corner.
  const [position, setPosition] = React.useState({
    left: CHART_META_DEFAULT_LEFT,
    top: CHART_META_DEFAULT_TOP,
  });

  // useRef = a box that keeps a value between redraws without causing a redraw. Where the card was
  // when the current drag started.
  const dragOriginRef = React.useRef(position);

  // Size of the area the card may move in: the measured chart area, or the screen size as
  // fallback.
  const containerWidth = bounds.width > 0 ? bounds.width : viewport.width;
  const containerHeight = bounds.height > 0 ? bounds.height : viewport.height;

  // useCallback = keeps the same function between redraws. Keeps a wanted place inside the area,
  // with a small padding from each edge.
  const resolveCardPosition = React.useCallback(
    (left: number, top: number) => ({
      left: clampOverlayOffset(left, containerWidth, cardSize.width),
      top: clampOverlayOffset(top, containerHeight, cardSize.height),
    }),
    [cardSize.height, cardSize.width, containerHeight, containerWidth],
  );

  // Moves the card to a place (kept inside the area) and returns the place used.
  const applyCardPosition = React.useCallback(
    (left: number, top: number) => {
      const nextPosition = resolveCardPosition(left, top);
      setPosition(nextPosition);
      return nextPosition;
    },
    [resolveCardPosition],
  );

  // useEffect = runs after the screen is drawn and again when the listed values change. When the
  // area or the card size changes (for example the phone turns), pull the card back inside.
  React.useEffect(() => {
    setPosition((current) => resolveCardPosition(current.left, current.top));
  }, [resolveCardPosition]);

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // The drag handler for the card.
  const panResponder = React.useMemo(
    () =>
      PanResponder.create({
        // The card takes every touch that starts on it, so the chart under it does not scroll.
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,

        // A finger that moved more than 4 points counts as a drag.
        onMoveShouldSetPanResponder: (_event, gestureState) =>
          Math.abs(gestureState.dx) > 4 || Math.abs(gestureState.dy) > 4,
        onMoveShouldSetPanResponderCapture: (_event, gestureState) =>
          Math.abs(gestureState.dx) > 4 || Math.abs(gestureState.dy) > 4,

        // Drag starts: remember where the card is now.
        onPanResponderGrant: () => {
          dragOriginRef.current = position;
        },

        // While dragging: start place plus how far the finger moved.
        onPanResponderMove: (_event, gestureState) => {
          applyCardPosition(
            dragOriginRef.current.left + gestureState.dx,
            dragOriginRef.current.top + gestureState.dy,
          );
        },

        // Finger lifted: set the final place.
        onPanResponderRelease: (_event, gestureState) => {
          applyCardPosition(
            dragOriginRef.current.left + gestureState.dx,
            dragOriginRef.current.top + gestureState.dy,
          );
        },

        // The system took over the touch: keep the card where it was dragged to.
        onPanResponderTerminate: (_event, gestureState) => {
          applyCardPosition(
            dragOriginRef.current.left + gestureState.dx,
            dragOriginRef.current.top + gestureState.dy,
          );
        },

        // Do not give the touch away to other parts while dragging.
        onPanResponderTerminationRequest: () => false,
      }),
    [applyCardPosition, position],
  );

  // Hidden: draw nothing.
  if (!visible) {
    return null;
  }

  return (
    // The card's outer box, placed at the current position. It catches all touches for dragging.
    // Avoid permanent Android hardware FBO / saveLayer here because OHLC text ticks continuously
    // and would invalidate and re-upload an offscreen texture on every price tick.
    <View
      collapsable={false}
      pointerEvents="box-only"
      style={[
        styles.chartMetaOverlay,
        {
          top: position.top,
          left: position.left,
        },
      ]}
      {...panResponder.panHandlers}
    >
      {/* Row of label / value pairs. Its size is measured so the edge clamp knows how big the card
          is. */}
      <View
        style={styles.chartMetaOhlc}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;

          // Store the new size only when it really changed, to avoid extra redraws.
          setCardSize((current) =>
            current.width === width && current.height === height
              ? current
              : { width, height },
          );
        }}
      >
        {/* One pair per item: a grey label and a colored value. */}
        {items.map((item) => (
          <View key={item.label} style={styles.chartMetaPair}>
            <Text style={styles.chartMetaLabel}>{item.label}</Text>
            <Text style={[styles.chartMetaValue, { color: isUp ? upColor : downColor }]}>{item.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

