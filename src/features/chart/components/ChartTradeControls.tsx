// =============================================================================
// FILE: ChartTradeControls.tsx
//
// Three input controls used by the trade panel of the native Chart screen:
// - ChartStepperModal: a small popup to set one number (order price, stop limit price, SL, TP or
//   volume). It has minus / plus buttons, the value in the middle with the values one step below
//   and above, and Cancel / OK. For prices it shows a scroll wheel; it can also allow typing.
// - ChartFooterLotPicker: a popup card above the Buy / Sell bar for choosing a lot size quickly.
//   On the left are quick buttons (for example +0.01, +0.1, +1); on the right a scrolling list of
//   lot values to tap.
// - ChartTradeVolumeSlider: a slider to drag the lot size between its minimum and maximum. It
//   follows the finger on the UI thread (Reanimated) so it stays smooth.
// The styles come from the Chart screen styles (passed in as a prop). Words used: lot / volume =
// trade size; step = the smallest allowed change of the lot or price; SL / TP = stop loss / take
// profit.
// =============================================================================

// Imports: buttons, React Native views, safe area sizes, gestures and Reanimated animation,
// translations, price / number helpers, the price scroll wheel, lot helpers and chart constants.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import React, {  } from 'react';
import { InputAccessoryView, Keyboard, KeyboardAvoidingView, Modal, PanResponder, ScrollView, StyleSheet, Text, TextInput, View, Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { isAndroidWorkletsTeardownSafe } from '../../../utils/workletsTeardownSafety';
import { useTranslation } from '../../../i18n/useTranslation';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { parsePositiveDecimalInput } from '../../../utils/decimalInput';
import { PriceScrollWheel } from '../../trade/PriceScrollWheel';
import {
  normalizeTradeVolume,
  resolveTradeVolumeBounds,
  sanitizeTradeVolumeDraft,
  type TradeVolumeBounds,
} from '../../../utils/tradeVolume';
import {
  buildFooterLotPickerQuickAdjustments,
  buildFooterLotPickerValues,
  type FooterLotPickerMode,
} from '../chartTradeInteractionUtils';


import { makeStyles } from "../ChartScreen.styles";
import { CHART_TRADE_SLIDER_THUMB_SIZE, FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT } from "../ChartScreen.constants";


// Popup to set one number with minus / plus buttons (see the file note above). "editable" allows
// typing the value; "priceReadout" shows prices in the server's format and uses a scroll wheel. OK
// sends the value back through the commit callback.
/**
 * Modal component allowing the user to step-adjust prices or trade volume with +/- buttons.
 */
export function ChartStepperModal({
  visible,
  title,
  initial,
  step,
  decimals,
  min,
  max,
  editable = false,
  priceReadout = false,
  styles,
  onClose,
  onCommit,
}: {
  visible: boolean;
  title: string;
  initial: number;
  step: number;
  decimals: number;
  min?: number;
  max?: number;
  editable?: boolean;
  priceReadout?: boolean;
  styles: ReturnType<typeof makeStyles>;
  onClose: () => void;
  onCommit: (next: number) => void;
}) {
  // Function that translates texts into the user's language.
  const { t } = useTranslation();
  const isIos = typeof Platform !== 'undefined' && Platform.OS === 'ios';
  const insets = typeof useSafeAreaInsets === 'function'
    ? useSafeAreaInsets()
    : { top: 0, bottom: 0, left: 0, right: 0 };

  // The chosen number, and the text in the input field. useState = a value the screen remembers;
  // changing it redraws the screen.
  const [value, setValue] = React.useState(initial);
  const [draft, setDraft] = React.useState(() => initial.toFixed(Math.max(decimals, 0)));

  // Latest number and text, readable at once (state updates arrive later). useRef = a box that
  // keeps a value between redraws without causing a redraw.
  const valueRef = React.useRef(value);
  const draftRef = React.useRef(draft);

  // True once the user changed the value, so outside price updates stop replacing it.
  const draftEditedRef = React.useRef(false);

  // Keeps a number between the minimum and maximum and rounds it to the allowed decimals.
  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  const clamp = React.useCallback(
    (v: number) => {
      let out = v;
      if (typeof min === 'number') out = Math.max(min, out);
      if (typeof max === 'number') out = Math.min(max, out);

      return Number(out.toFixed(Math.max(decimals, 0)));
    },
    [decimals, max, min],
  );

  // When the popup opens (or the start value changes while untouched), load the start value.
  // useEffect = runs after the screen is drawn and again when the listed values change.
  React.useEffect(() => {
    // Popup closed: forget that the user edited, so the next open starts fresh.
    if (!visible) {
      draftEditedRef.current = false;
      return;
    }

    // A live Bid can seed an unset pending price, but must not replace typing.
    if (draftEditedRef.current) return;

    // Load the start value into the number and the text.
    const nextValue = clamp(initial);
    valueRef.current = nextValue;
    draftRef.current = nextValue.toFixed(decimals);
    setValue(nextValue);
    setDraft(draftRef.current);
  }, [clamp, decimals, initial, visible]);

  // Sets a new number and rewrites the text from it. Returns the final (limited) number.
  const syncDraftToValue = React.useCallback((nextValue: number) => {
    const clampedValue = clamp(nextValue);
    valueRef.current = clampedValue;
    draftRef.current = clampedValue.toFixed(decimals);
    setValue(clampedValue);
    setDraft(draftRef.current);

    return clampedValue;
  }, [clamp, decimals]);

  // Minus / plus: move the value one step down or up.
  const bump = React.useCallback(
    (dir: -1 | 1) => {
      draftEditedRef.current = true;
      return syncDraftToValue(valueRef.current + dir * step);
    },
    [step, syncDraftToValue],
  );

  // Popup closed: draw nothing.
  if (!visible) return null;

  // The values one step below and above, shown in gray around the current value.
  const prev = clamp(value - step);
  const next = clamp(value + step);

  // Text for a value: server price format for prices, fixed decimals otherwise.
  const formatReadout = (price: number) => priceReadout ? formatBackendPrice(price) : price.toFixed(decimals);

  // Called on each typed character.
  const handleDraftChange = (text: string) => {
    // Accept a comma as decimal point for prices; clean lot text with the lot helper.
    const nextDraft = priceReadout ? text.replace(',', '.') : sanitizeTradeVolumeDraft(text);

    // For prices, refuse anything that is not digits with at most one decimal point.
    if (priceReadout && !/^\d*\.?\d*$/.test(nextDraft)) return;
    draftEditedRef.current = true;
    draftRef.current = nextDraft;
    setDraft(nextDraft);

    // Empty or only "." so far: keep the text but do not change the number yet.
    if (!nextDraft.trim() || nextDraft === '.') {
      return;
    }

    // A real number: update the value (kept inside the limits).
    const parsed = Number(nextDraft);
    if (Number.isFinite(parsed)) {
      valueRef.current = clamp(parsed);
      setValue(valueRef.current);
    }
  };

  // Turns the typed text into the final value. Returns nothing when the text is not acceptable.
  const commitDraft = () => {
    const parsed = priceReadout ? parsePositiveDecimalInput(draftRef.current) : Number(draftRef.current);

    // The price text is not a positive number: do not accept it.
    if (parsed === undefined) return undefined;

    // Not a number at all: go back to the last good value.
    if (!Number.isFinite(parsed)) {
      return syncDraftToValue(valueRef.current);
    }

    // A price must stay above zero after the limits.
    if (priceReadout && clamp(parsed) <= 0) return undefined;

    return syncDraftToValue(parsed);
  };

  // OK button: take the typed or chosen value, send it to the parent and close.
  const commitValue = () => {
    const nextValue = editable ? commitDraft() : valueRef.current;
    if (nextValue === undefined) return;
    onCommit(nextValue);
    onClose();
  };

  const stepperAccessoryId = 'chart-stepper-modal-done-accessory';
  const accessoryCardStyle = typeof StyleSheet.flatten === 'function'
    ? StyleSheet.flatten(styles.stepperModalCard)
    : undefined;
  const ModalLayer = typeof KeyboardAvoidingView !== 'undefined' ? KeyboardAvoidingView : View;

  // The current value in the middle: a text field when typing is allowed, plain text otherwise.
  const selectedReadout = editable ? (
    <TextInput
      style={[styles.stepperModalMain, styles.stepperModalMainInput]}
      value={draft} onChangeText={handleDraftChange} onBlur={commitDraft}

      // On "done", accept the text and close the keyboard.
      onSubmitEditing={() => { commitDraft(); Keyboard.dismiss(); }}
      keyboardType="decimal-pad" returnKeyType="done" selectTextOnFocus
      inputAccessoryViewID={isIos ? stepperAccessoryId : undefined}
      autoCorrect={false} autoCapitalize="none" maxLength={12} accessibilityLabel={title}
    />
  ) : <Text style={styles.stepperModalMain}>{formatReadout(value)}</Text>;

  return (
    // See-through popup that fades in. Android back closes it.
    <Modal
      transparent
      visible
      animationType={isIos ? 'none' : 'fade'}
      {...OVERLAY_MODAL_PROPS}
      onRequestClose={onClose}
    >
      {/* Dark layer; a tap outside the card closes the popup. */}
      <View needsOffscreenAlphaCompositing={false} style={[styles.stepperModalLayer, { padding: 0 }]}>
        <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />
        <ModalLayer
          {...(typeof KeyboardAvoidingView !== 'undefined'
            ? { behavior: 'padding' as const, enabled: true }
            : undefined)}
          pointerEvents="box-none"
          style={{ flex: 1, width: '100%' }}
        >
          <View
            pointerEvents="box-none"
            style={{
              flex: 1,
              width: '100%',
              alignItems: 'center',
              justifyContent: 'center',
              paddingTop: Math.max(insets.top, 16),
              paddingBottom: Math.max(insets.bottom, 16),
              paddingLeft: Math.max(insets.left, 16),
              paddingRight: Math.max(insets.right, 16),
            }}
          >
            {/* The card: title, then the minus / value / plus row. */}
            <View needsOffscreenAlphaCompositing={false} style={styles.stepperModalCard}>
              {title ? <Text style={styles.stepperModalTitle}>{title}</Text> : null}
              <View style={styles.stepperModalBody}>
                {/* Minus button: one step down. */}
                <Pressable style={styles.stepperModalMinus} onPress={() => bump(-1)} hitSlop={10}>
                  <Text style={styles.stepperModalMinusText}>−</Text>
                </Pressable>
                <View style={styles.stepperModalStack}>
                  {/* For prices: a scroll wheel; scrolling marks the value as edited, closes the
                      keyboard and updates the value. */}
                  {priceReadout ? <PriceScrollWheel label={title} value={value} step={step} decimals={decimals} min={min} max={max}
                    textStyle={styles.stepperModalGhost} selectionStyle={styles.stepperModalWheelSelection}
                    onScrollStart={() => { draftEditedRef.current = true; Keyboard.dismiss(); }}
                    onChange={syncDraftToValue}>{selectedReadout}</PriceScrollWheel> : <>

                    {/* For other values: the value below, the current value and the value above, with
                        lines between. */}
                    <Text style={styles.stepperModalGhost}>{formatReadout(prev)}</Text>
                    <View style={styles.stepperModalDivider} />
                    {selectedReadout}
                    <View style={styles.stepperModalDivider} />
                    <Text style={styles.stepperModalGhost}>{formatReadout(next)}</Text>
                  </>}
                </View>

                {/* Plus button: one step up. */}
                <Pressable style={styles.stepperModalPlus} onPress={() => bump(1)} hitSlop={10}>
                  <Text style={styles.stepperModalPlusText}>+</Text>
                </Pressable>
              </View>

              {/* Hint under the wheel for prices. */}
              {priceReadout ? <Text style={styles.stepperModalDragHint}>{t('Scroll up or down to select a price')}</Text> : null}

              {/* Cancel and OK. OK is disabled when the typed price is not a valid positive number. */}
              <View style={styles.stepperModalActions}>
                <Pressable onPress={onClose} hitSlop={8}>
                  <Text style={styles.stepperModalCancel}>{t('Cancel')}</Text>
                </Pressable>
                <Pressable
                  onPress={commitValue}
                  disabled={editable && priceReadout && parsePositiveDecimalInput(draft) === undefined}
                  hitSlop={8}
                >
                  <Text style={styles.stepperModalOk}>{t('OK')}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </ModalLayer>
      </View>
      {isIos && editable && typeof InputAccessoryView !== 'undefined' ? (
        <InputAccessoryView nativeID={stepperAccessoryId}>
          <View
            style={[
              {
                flexDirection: 'row',
                justifyContent: 'flex-end',
                alignItems: 'center',
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: 'rgba(148, 163, 184, 0.3)',
                backgroundColor: '#1E1E1E',
              },
              accessoryCardStyle?.backgroundColor ? { backgroundColor: accessoryCardStyle.backgroundColor } : null,
              accessoryCardStyle?.borderColor ? { borderTopColor: accessoryCardStyle.borderColor } : null,
            ]}
          >
            <Pressable
              onPress={() => {
                commitDraft();
                Keyboard.dismiss();
              }}
              hitSlop={8}
              style={{ paddingHorizontal: 10, paddingVertical: 4 }}
            >
              <Text style={styles.stepperModalOk}>{t('Done')}</Text>
            </Pressable>
          </View>
        </InputAccessoryView>
      ) : null}
    </Modal>
  );
}

// Popup card above the Buy / Sell bar for picking a lot size (see the file note above). "mode"
// says how it was opened: from the lot value (pick any lot), or from the down / up arrow (pick how
// much smaller or bigger). "bottomOffset" is how far above the screen bottom it sits.
/**
 * A tappable footer component displaying the currently selected lot size, opening the ChartStepperModal when pressed.
 */
export function ChartFooterLotPicker({
  visible,
  mode,
  value,
  bounds,
  bottomOffset,
  styles,
  onClose,
  onSelect,
}: {
  visible: boolean;
  mode: FooterLotPickerMode;
  value: number;
  bounds?: TradeVolumeBounds;
  bottomOffset: number;
  styles: ReturnType<typeof makeStyles>;
  onClose: () => void;
  onSelect: (next: number) => void;
}) {
  // Space left for the card: screen size minus the safe areas (notch, home bar) and a margin.
  const windowSize = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const availableWidth = Math.max(1, windowSize.width - safeInsets.left - safeInsets.right - 24);
  const availableHeight = Math.max(1, windowSize.height - bottomOffset - safeInsets.top - 24);

  // Link to the value list, so it can scroll to the chosen range.
  const valueScrollRef = React.useRef<ScrollView>(null);

  // The quick button the user picked (by its size in lot steps), or null for the default one.
  const [activeRangeMultiplier, setActiveRangeMultiplier] = React.useState<number | null>(null);

  // Lot limits with safe defaults (min, max, step, decimals). useMemo = remembers a calculated
  // value and only recalculates when the listed inputs change.
  const resolved = React.useMemo(() => resolveTradeVolumeBounds(bounds), [bounds]);

  // The quick buttons on the left, built from the current lot and mode.
  const quickAdjustments = React.useMemo(
    () => buildFooterLotPickerQuickAdjustments(value, mode, bounds),
    [bounds, mode, value],
  );

  // Which quick button is active: none when picking any lot, else the user's pick or the first
  // one.
  const defaultRangeMultiplier = quickAdjustments[0]?.multiplier ?? 1;
  const selectedRangeMultiplier = mode === 'absolute'
    ? undefined
    : activeRangeMultiplier ?? defaultRangeMultiplier;

  // The lot values in the list on the right, for the current mode and quick button.
  const valueOptions = React.useMemo(
    () => buildFooterLotPickerValues(value, mode, bounds, selectedRangeMultiplier),
    [bounds, mode, selectedRangeMultiplier, value],
  );

  // Current lot rounded to a valid step, and a tiny margin for comparing decimal numbers.
  const normalizedValue = normalizeTradeVolume(value, bounds);
  const selectionEpsilon = resolved.stepVolume / 1000;

  // First list row of the chosen range, so the list can scroll there.
  const activeValueStartIndex = mode === 'absolute'
    ? 0
    : Math.max(0, valueOptions.findIndex((option) => option.multiplier >= (selectedRangeMultiplier ?? 0)));

  // Reset the quick button choice when the popup opens, closes or changes mode or limits.
  React.useEffect(() => {
    setActiveRangeMultiplier(null);
  }, [bounds, mode, visible]);

  // In arrow mode, scroll the value list to the chosen range on the next frame.
  React.useEffect(() => {
    if (!visible || mode === 'absolute' || activeValueStartIndex < 0) {
      return;
    }

    requestAnimationFrame(() => {
      valueScrollRef.current?.scrollTo({
        y: activeValueStartIndex * FOOTER_LOT_PICKER_VALUE_ITEM_HEIGHT,
        animated: true,
      });
    });
  }, [activeValueStartIndex, mode, selectedRangeMultiplier, visible]);

  // Popup closed: draw nothing.
  if (!visible) {
    return null;
  }

  return (
    // Layer over the screen. Only its children take touches.
    <View pointerEvents="box-none" style={styles.footerLotPickerLayer}>
      {/* Invisible area above the Buy / Sell bar: a tap there closes the picker. */}
      <Pressable
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: Math.max(0, bottomOffset - 8),
        }}
        onPress={onClose}
      />

      {/* The card, placed just above the Buy / Sell bar, wide enough for 4 quick buttons (+0.01, +0.1, +0.5, +1). */}
      <View
        style={[
          styles.footerLotPickerCard,
          styles.footerLotPickerCardVertical,
          {
            bottom: bottomOffset,
            width: Math.min(availableWidth, 260),
            maxHeight: Math.min(availableHeight, 384),
          },
        ]}
      >
        <View style={styles.footerLotPickerVerticalBody}>
          {/* Top row: positive quick-jump range buttons (+0.01, +0.1, +0.5, +1). */}
          <View style={styles.footerLotPickerQuickRail}>
            {quickAdjustments.map((option) => {
              // In arrow mode, highlight the chosen quick button.
              const active = mode !== 'absolute' && option.multiplier === selectedRangeMultiplier;

              return (
                <Pressable
                  key={option.key}
                  style={[styles.footerLotPickerQuickButton, active && styles.footerLotPickerQuickButtonActive]}

                  // Picking any lot: the quick button sets the lot at once. Arrow mode: the quick
                  // button only changes the range shown in the list.
                  onPress={() => {
                    if (mode === 'absolute') {
                      onSelect(option.nextValue);
                      return;
                    }

                    setActiveRangeMultiplier(option.multiplier);
                  }}
                  hitSlop={6}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.footerLotPickerQuickText, active && styles.footerLotPickerQuickTextActive]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Right column: scrolling list of lot values. On iOS a drag that starts on a row still
              scrolls. */}
          <ScrollView
            canCancelContentTouches={Platform.OS === 'ios'}
            ref={valueScrollRef}
            showsVerticalScrollIndicator={valueOptions.length > 5}
            style={styles.footerLotPickerValuesScrollVertical}
            contentContainerStyle={styles.footerLotPickerValuesContentVertical}
            keyboardShouldPersistTaps="always"
          >
            {valueOptions.map((option) => {
              // Highlight the current lot (when picking any lot), and the row that starts the
              // chosen range.
              const active = mode === 'absolute' && Math.abs(option.value - normalizedValue) <= selectionEpsilon;
              const isRangeSelector = mode !== 'absolute' && typeof option.rangeMultiplier === 'number';
              const isRangeBoundary = isRangeSelector && option.multiplier === selectedRangeMultiplier;

              return (
                <Pressable
                  key={option.key}
                  style={[
                    styles.footerLotPickerValueButton,
                    styles.footerLotPickerValueButtonVertical,
                    active && styles.footerLotPickerValueButtonActive,
                    isRangeBoundary && styles.footerLotPickerValueButtonRange,
                  ]}

                  // Tap a value: set the lot. A row that is also a range start also selects that
                  // range.
                  onPress={() => {
                    if (isRangeSelector && typeof option.rangeMultiplier === 'number') {
                      setActiveRangeMultiplier(option.rangeMultiplier);
                    }

                    onSelect(option.value);
                  }}
                  hitSlop={6}
                >
                  {/* The lot value text, styled for the current lot or the range start. */}
                  <Text
                    style={[
                      styles.footerLotPickerValueText,
                      active && styles.footerLotPickerValueTextActive,
                      isRangeBoundary && styles.footerLotPickerValueTextRange,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </View>
  );
}

// A lot size slider: a track with a filled part and a round thumb. Dragging or tapping changes the
// lot in whole steps between the minimum and maximum lot.
/**
 * A slider component used to rapidly adjust the trade volume (lot size) within the chart's one-click trading panel.
 */
type ChartTradeVolumeSliderProps = {
  styles: ReturnType<typeof makeStyles>;
  value: number;
  bounds: { minVolume?: number | null; maxVolume?: number | null; stepVolume?: number | null };
  onChange: (next: number) => void;
};

/**
 * Worklet-free volume slider for legacy Android binaries (< 103 running
 * `react-native-worklets@0.13.0`, `RTX5-MOBILE-3W`). Uses RNGH `.runOnJS(true)`
 * so zero Reanimated worklets / `RetainingSerializableStore` objects are allocated.
 */
function ChartTradeVolumeSliderLegacyAndroid({
  styles,
  value,
  bounds,
  onChange,
}: ChartTradeVolumeSliderProps) {
  const resolved = React.useMemo(() => resolveTradeVolumeBounds(bounds), [bounds]);
  const { minVolume, maxVolume } = resolved;
  const resolvedRef = React.useRef(resolved);
  resolvedRef.current = resolved;

  const [trackWidth, setTrackWidth] = React.useState(0);
  const trackWidthRef = React.useRef(0);
  const clampedExternalValue = Math.min(maxVolume, Math.max(minVolume, value));
  const externalProgress =
    (clampedExternalValue - minVolume) / Math.max(maxVolume - minVolume, resolved.stepVolume);
  const [progress, setProgress] = React.useState(externalProgress);
  const progressRef = React.useRef(externalProgress);
  const sliderDraggingRef = React.useRef(false);
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const lastCommittedValueRef = React.useRef(clampedExternalValue);
  const thumbRadius = CHART_TRADE_SLIDER_THUMB_SIZE / 2;

  React.useEffect(() => {
    if (!sliderDraggingRef.current) {
      const clamped = Math.min(1, Math.max(0, externalProgress));
      progressRef.current = clamped;
      setProgress(clamped);
      lastCommittedValueRef.current = clampedExternalValue;
    }
  }, [clampedExternalValue, externalProgress]);

  const applyTouchX = React.useCallback((x: number, immediate: boolean) => {
    const width = trackWidthRef.current;
    if (width <= 0) return;
    const usable = Math.max(1, width - CHART_TRADE_SLIDER_THUMB_SIZE);
    const ratio = Math.min(1, Math.max(0, (x - CHART_TRADE_SLIDER_THUMB_SIZE / 2) / usable));
    progressRef.current = ratio;
    setProgress(ratio);

    const r = resolvedRef.current;
    const step = Math.max(r.stepVolume, 0.0000001);
    const raw = r.minVolume + ratio * (r.maxVolume - r.minVolume);
    const stepped = r.minVolume + Math.round((raw - r.minVolume) / step) * step;
    const clamped = Math.min(r.maxVolume, Math.max(r.minVolume, stepped));
    const factor = Math.pow(10, Math.max(0, r.decimals));
    const nextValue = Math.round(clamped * factor) / factor;

    const epsilon = r.stepVolume / 1000;
    if (immediate || Math.abs(nextValue - lastCommittedValueRef.current) > epsilon) {
      lastCommittedValueRef.current = nextValue;
      onChangeRef.current(nextValue);
    }
  }, []);

  const sliderTrackRef = React.useRef<View | null>(null);
  const trackPageXRef = React.useRef(0);

  const sliderPanResponder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          sliderDraggingRef.current = true;
          const locX = evt.nativeEvent.locationX;
          const pageX = evt.nativeEvent.pageX;
          if (Number.isFinite(pageX) && Number.isFinite(locX)) {
            trackPageXRef.current = pageX - locX;
          }
          if (Number.isFinite(locX)) {
            applyTouchX(locX, false);
          }
        },
        onPanResponderMove: (evt) => {
          const pageX = evt.nativeEvent.pageX;
          const nextX = Number.isFinite(pageX)
            ? pageX - trackPageXRef.current
            : evt.nativeEvent.locationX;
          if (Number.isFinite(nextX)) {
            applyTouchX(nextX, false);
          }
        },
        onPanResponderRelease: (evt) => {
          const pageX = evt.nativeEvent.pageX;
          const nextX = Number.isFinite(pageX)
            ? pageX - trackPageXRef.current
            : evt.nativeEvent.locationX;
          if (Number.isFinite(nextX)) {
            applyTouchX(nextX, true);
          }
          sliderDraggingRef.current = false;
        },
        onPanResponderTerminate: () => {
          sliderDraggingRef.current = false;
        },
      }),
    [applyTouchX],
  );

  const usable = Math.max(0, trackWidth - CHART_TRADE_SLIDER_THUMB_SIZE);
  const clampedProgress = Math.min(1, Math.max(0, progress));

  return (
    <View
      ref={sliderTrackRef}
      style={styles.chartTradeSliderTouch}
      {...sliderPanResponder.panHandlers}
      onLayout={(e) => {
        const nextWidth = e.nativeEvent.layout.width;
        trackWidthRef.current = nextWidth;
        setTrackWidth(nextWidth);
      }}
    >
      <View style={styles.chartTradeSliderTrack} pointerEvents="none">
        <View style={[styles.chartTradeSliderFill, { width: thumbRadius + clampedProgress * usable }]} />
      </View>
      <View style={[styles.chartTradeSliderThumb, { left: clampedProgress * usable }]} pointerEvents="none" />
    </View>
  );
}

export function ChartTradeVolumeSlider(props: ChartTradeVolumeSliderProps) {
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <ChartTradeVolumeSliderLegacyAndroid {...props} />;
  }
  return <ChartTradeVolumeSliderReanimated {...props} />;
}

function ChartTradeVolumeSliderReanimated({
  styles,
  value,
  bounds,
  onChange,
}: ChartTradeVolumeSliderProps) {
  // Lot limits with safe defaults.
  const resolved = React.useMemo(() => resolveTradeVolumeBounds(bounds), [bounds]);
  const { minVolume, maxVolume } = resolved;

  // Latest limits for the normal JavaScript side.
  const resolvedRef = React.useRef(resolved);

  // Shared values: they live on the UI thread so the drag can move the thumb without waiting for
  // JavaScript. Track width, current lot, thumb position (0 to 1) and the lot limits.
  const trackWidthShared = useSharedValue(0);
  const sliderValueShared = useSharedValue(value);
  const sliderProgressShared = useSharedValue(
    (Math.min(maxVolume, Math.max(minVolume, value)) - minVolume) /
      Math.max(maxVolume - minVolume, resolved.stepVolume),
  );

  const minVolumeShared = useSharedValue(resolved.minVolume);
  const maxVolumeShared = useSharedValue(resolved.maxVolume);
  const stepVolumeShared = useSharedValue(resolved.stepVolume);
  const decimalsShared = useSharedValue(resolved.decimals);

  // Whether the finger is on the slider right now.
  const sliderDraggingRef = React.useRef(false);

  // Latest change callback, the waiting frame, the value waiting to be sent, and the last value
  // sent.
  const onChangeRef = React.useRef(onChange);
  const commitFrameRef = React.useRef<number | null>(null);
  const pendingCommitValueRef = React.useRef<number | null>(null);
  const lastCommittedValueRef = React.useRef(value);

  // Keep the latest change callback.
  React.useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // The parent's lot kept inside the limits, and half the thumb size.
  const clampedExternalValue = Math.min(maxVolume, Math.max(minVolume, value));
  const thumbRadius = CHART_TRADE_SLIDER_THUMB_SIZE / 2;

  // Copy new limits to the UI thread. When the user is not dragging, also move the thumb to the
  // parent's lot (for example after the lot was changed elsewhere).
  React.useEffect(() => {
    resolvedRef.current = resolved;
    minVolumeShared.value = resolved.minVolume;
    maxVolumeShared.value = resolved.maxVolume;
    stepVolumeShared.value = resolved.stepVolume;
    decimalsShared.value = resolved.decimals;
    if (!sliderDraggingRef.current) {
      sliderValueShared.value = clampedExternalValue;
      const range = Math.max(resolved.maxVolume - resolved.minVolume, resolved.stepVolume);
      sliderProgressShared.value = Math.min(1, Math.max(0, (clampedExternalValue - resolved.minVolume) / range));
      lastCommittedValueRef.current = clampedExternalValue;
    }
  }, [
    clampedExternalValue,
    decimalsShared,
    maxVolumeShared,
    minVolumeShared,
    resolved,
    sliderProgressShared,
    sliderValueShared,
    stepVolumeShared,
  ]);

  // Sends the waiting lot value to the parent, unless it is the same as the last value sent.
  const flushPendingCommit = React.useCallback(() => {
    commitFrameRef.current = null;
    const nextValue = pendingCommitValueRef.current;
    pendingCommitValueRef.current = null;

    // Nothing waiting.
    if (nextValue === null) {
      return;
    }

    const epsilon = resolvedRef.current.stepVolume / 1000;

    // Same value as last time (within a tiny margin): do not send again.
    if (Math.abs(nextValue - lastCommittedValueRef.current) <= epsilon) {
      return;
    }

    lastCommittedValueRef.current = nextValue;
    onChangeRef.current(nextValue);
  }, []);

  // Plans sending a lot value: at most once per frame while dragging, at once when the drag ends.
  const scheduleCommit = React.useCallback((nextValue: number, immediate = false) => {
    pendingCommitValueRef.current = nextValue;

    // Drag ended: cancel the waiting frame and send now.
    if (immediate) {
      if (commitFrameRef.current !== null) {
        cancelAnimationFrame(commitFrameRef.current);
        commitFrameRef.current = null;
      }

      flushPendingCommit();
      return;
    }

    // A send is already planned for this frame; it will pick up the newest value.
    if (commitFrameRef.current !== null) {
      return;
    }

    commitFrameRef.current = requestAnimationFrame(flushPendingCommit);
  }, [flushPendingCommit]);

  // When the slider goes away, cancel a planned send.
  React.useEffect(() => () => {
    if (commitFrameRef.current !== null) {
      cancelAnimationFrame(commitFrameRef.current);
    }
  }, []);

  // Remembers whether the user is dragging (called from the UI thread).
  const setSliderDragging = React.useCallback((dragging: boolean) => {
    sliderDraggingRef.current = dragging;
  }, []);

  // The drag gesture. Its helper functions are "worklets": they run on the UI thread.
  const sliderGesture = React.useMemo(() => {
    // Turns the finger position into a 0 to 1 position on the track (the thumb edges are not
    // counted).
    const resolveRatioFromX = (x: number) => {
      'worklet';
      const width = trackWidthShared.value;

      // Track not measured yet: keep the current position.
      if (width <= 0) {
        return sliderProgressShared.value;
      }

      const usable = Math.max(1, width - CHART_TRADE_SLIDER_THUMB_SIZE);

      return Math.min(1, Math.max(0, (x - CHART_TRADE_SLIDER_THUMB_SIZE / 2) / usable));
    };

    // Turns a 0 to 1 position into a lot size: snapped to whole steps, kept in the limits, and
    // rounded to the lot decimals.
    const resolveValueFromRatio = (ratio: number) => {
      'worklet';
      const min = minVolumeShared.value;
      const max = maxVolumeShared.value;
      const step = Math.max(stepVolumeShared.value, 0.0000001);
      const raw = min + ratio * (max - min);
      const stepped = min + Math.round((raw - min) / step) * step;
      const clamped = Math.min(max, Math.max(min, stepped));
      const factor = Math.pow(10, Math.max(0, decimalsShared.value));

      return Math.round(clamped * factor) / factor;
    };

    // Drag gesture that starts at once (even a tap counts) but only takes over after a 2 point
    // sideways move.
    return Gesture.Pan()
      .minDistance(0)
      .activeOffsetX([-2, 2])

      // Finger down: mark dragging, jump the thumb to the finger and plan sending the value.
      .onBegin((event) => {
        runOnJS(setSliderDragging)(true);
        const ratio = resolveRatioFromX(event.x);
        sliderProgressShared.value = ratio;
        const nextValue = resolveValueFromRatio(ratio);
        sliderValueShared.value = nextValue;
        runOnJS(scheduleCommit)(nextValue, false);
      })

      // Finger moves: move the thumb and plan sending the value (at most once per frame).
      .onUpdate((event) => {
        const ratio = resolveRatioFromX(event.x);
        sliderProgressShared.value = ratio;
        const nextValue = resolveValueFromRatio(ratio);
        sliderValueShared.value = nextValue;
        runOnJS(scheduleCommit)(nextValue, false);
      })

      // Finger lifted: set the final position and send the value at once.
      .onEnd((event) => {
        const ratio = resolveRatioFromX(event.x);
        sliderProgressShared.value = ratio;
        const nextValue = resolveValueFromRatio(ratio);
        sliderValueShared.value = nextValue;
        runOnJS(scheduleCommit)(nextValue, true);
      })

      // Gesture finished in any way: no longer dragging.
      .onFinalize(() => {
        runOnJS(setSliderDragging)(false);
      });
  }, [scheduleCommit]);

  // Width of the filled part of the track, from the thumb position (runs on the UI thread).
  const animatedFillStyle = useAnimatedStyle(() => {
    const width = trackWidthShared.value;
    const progress = Math.min(1, Math.max(0, sliderProgressShared.value));
    const usable = Math.max(0, width - CHART_TRADE_SLIDER_THUMB_SIZE);

    return { width: thumbRadius + progress * usable };
  });

  // Left position of the thumb, from the thumb position.
  const animatedThumbStyle = useAnimatedStyle(() => {
    const width = trackWidthShared.value;
    const progress = Math.min(1, Math.max(0, sliderProgressShared.value));
    const usable = Math.max(0, width - CHART_TRADE_SLIDER_THUMB_SIZE);

    return { left: progress * usable };
  });

  return (
    // Touch area that listens to the drag gesture.
    <GestureDetector gesture={sliderGesture}>
      <View
        style={styles.chartTradeSliderTouch}

        // Measure the track width once it is on screen.
        onLayout={(e) => {
          trackWidthShared.value = e.nativeEvent.layout.width;
        }}
      >
        {/* The track with its filled part. */}
        <View style={styles.chartTradeSliderTrack}>
          <Animated.View style={[styles.chartTradeSliderFill, animatedFillStyle]} />
        </View>

        {/* The round thumb. */}
        <Animated.View
          style={[
            styles.chartTradeSliderThumb,
            animatedThumbStyle,
          ]}
        />
      </View>
    </GestureDetector>
  );
}
