// =============================================================================
// FILE: QuotesHeaderSearch.tsx
//
// The search bar of the Quotes screen. It wraps the screen's top bar (the AppHeader).
//
// What the user sees: the top bar has a search button. Tapping it makes a search field grow out of
// that button, from right to left, until it fills the row. A round close (X) button stays at the
// right end. The menu button, the title and the other buttons fade away under the field, and the
// keyboard opens. Tapping X shrinks the field back into the button.
//
// How the field is drawn on each platform (see IosGlassSurface.tsx, which draws it):
// - iPhone with iOS 26 or newer: real Apple "Liquid Glass".
// - Older iPhones: a frosted blur.
// - Android, and iPhones with the "Reduce Transparency" setting on: a normal solid search bar in
//   the Quotes colors.
//
// Two rules this file follows. They come from the other glass surfaces in the app:
// - Apple's glass stops drawing for good when a view above it turns see-through. So nothing above
//   the glass is ever faded here. Only the position and size of the field change, and only the
//   things inside the field fade.
// - Hidden tabs are made see-through. So the glass is only drawn while Quotes is the visible
//   screen, and it is built again when the screen comes back.
//
// Used by QuotesScreen.tsx. The padding numbers come from AppHeader.tsx, so the field always sits
// exactly on the top bar's row.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated as RNAnimated,
  AppState,
  BackHandler,
  Easing as RNEasing,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useAppHeaderContentInsets } from '../../ui/components/AppHeader';
import { FastPressable } from '../../ui/components/FastPressable';
import { IosGlassSurface } from '../../ui/components/IosGlassSurface';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import { isAndroidWorkletsTeardownSafe } from '../../utils/workletsTeardownSafety';

// Height of the search field. The close button is a circle of the same size.
const SEARCH_BAR_HEIGHT = 40;

// Empty space between the search field and the close button.
const SEARCH_CLOSE_GAP = 8;

// How long the field takes to grow and to shrink, in milliseconds.
const SEARCH_OPEN_MS = 380;
const SEARCH_CLOSE_MS = 260;

// What the Quotes screen gives to the search bar.
export type QuotesHeaderSearchProps = Readonly<{
  // True while the search field is shown.
  open: boolean;

  // True while Quotes is the visible screen.
  active: boolean;

  // The search text, and what to do when the user types.
  value: string;
  onChangeText: (text: string) => void;

  // Called when the user closes the search (the X button, or the Android back button).
  onRequestClose: () => void;

  // The grey hint text shown while the field is empty.
  placeholder: string;

  // Names read out by screen readers for the X button and for the small "clear text" button.
  closeLabel: string;
  clearLabel: string;

  // Optional keyboard capitalization mode (defaults to 'characters' for symbol search; Settings passes 'none').
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';

  // Optional external TextInput ref so callers (such as SettingsScreen) can also address the active input.
  inputRef?: React.RefObject<TextInput | null>;

  // Theme: dark or light, and the colors of the text, the icons and the solid bar.
  isDark: boolean;
  textColor: string;
  mutedColor: string;
  placeholderColor: string;
  surfaceColor: string;
  borderColor: string;

  // The top bar that the search field covers.
  children: ReactNode;
}>;

/**
 * Zero-worklet RN Animated Quotes search header for legacy Android binaries
 * (`build < 103`, where `react-native-worklets@0.13.0` can SIGSEGV/SIGBUS inside
 * `RetainingSerializableStore::~RetainingSerializableStore` during ART GC / teardown:
 * `RTX5-MOBILE-B` / `RTX5-MOBILE-35`). Allocates zero Reanimated worklets on Frame 0.
 */
function QuotesHeaderSearchLegacyAndroid({
  open,
  active,
  value,
  onChangeText,
  onRequestClose,
  placeholder,
  closeLabel,
  clearLabel,
  autoCapitalize = 'characters',
  inputRef: externalInputRef,
  isDark,
  textColor,
  mutedColor,
  placeholderColor,
  surfaceColor,
  borderColor,
  children,
}: QuotesHeaderSearchProps) {
  const progressRef = useRef<RNAnimated.Value | null>(null);
  if (progressRef.current === null) {
    progressRef.current = new RNAnimated.Value(open ? 1 : 0);
  }
  const progressAnim = progressRef.current;

  const [lingering, setLingering] = useState(open);
  if (open && !lingering) setLingering(true);
  const overlayMounted = open || lingering;

  const internalInputRef = useRef<TextInput>(null);
  const inputRef = externalInputRef ?? internalInputRef;
  const [hostWidth, setHostWidth] = useState(0);
  const handleHostLayout = useCallback((event: LayoutChangeEvent) => {
    setHostWidth(event.nativeEvent.layout.width);
  }, []);

  const contentInsets = useAppHeaderContentInsets();
  const rowWidth = Math.max(0, hostWidth - contentInsets.left - contentInsets.right);
  const collapsedLeft = Math.max(0, rowWidth - SEARCH_BAR_HEIGHT);
  const hasOpenedOnceRef = useRef(open);

  useEffect(() => {
    if (open) {
      hasOpenedOnceRef.current = true;
      progressAnim.stopAnimation();
      RNAnimated.timing(progressAnim, {
        toValue: 1,
        duration: SEARCH_OPEN_MS,
        easing: RNEasing.out(RNEasing.poly(4)),
        useNativeDriver: false,
      }).start();
      return undefined;
    }

    if (!hasOpenedOnceRef.current) {
      return undefined;
    }

    progressAnim.stopAnimation();
    RNAnimated.timing(progressAnim, {
      toValue: 0,
      duration: SEARCH_CLOSE_MS,
      easing: RNEasing.inOut(RNEasing.cubic),
      useNativeDriver: false,
    }).start();

    const timer = setTimeout(() => setLingering(false), SEARCH_CLOSE_MS + 60);
    return () => clearTimeout(timer);
  }, [open, progressAnim]);

  useEffect(() => {
    if (!open) {
      inputRef.current?.blur();
      return undefined;
    }
    const frame = requestAnimationFrame(() => {
      if (AppState.currentState === 'active') {
        inputRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [inputRef, open]);

  useEffect(() => {
    if (!open || !active) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onRequestClose();
      return true;
    });
    return () => subscription.remove();
  }, [active, onRequestClose, open]);

  const handleClear = useCallback(() => {
    onChangeText('');
  }, [onChangeText]);

  const headerOpacity = progressAnim.interpolate({
    inputRange: [0, 0.45],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });
  const closeIconOpacity = progressAnim.interpolate({
    inputRange: [0.3, 0.85],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  const barLeft = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [collapsedLeft, 0],
    extrapolate: 'clamp',
  });
  const barRight = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, SEARCH_BAR_HEIGHT + SEARCH_CLOSE_GAP],
    extrapolate: 'clamp',
  });

  return (
    <View onLayout={handleHostLayout}>
      <RNAnimated.View
        pointerEvents={open ? 'none' : 'auto'}
        needsOffscreenAlphaCompositing={false}
        style={{ opacity: headerOpacity }}
      >
        {children}
      </RNAnimated.View>

      {overlayMounted ? (
        <View
          pointerEvents={open ? 'box-none' : 'none'}
          style={[
            styles.overlay,
            {
              paddingTop: contentInsets.top,
              paddingBottom: contentInsets.bottom,
              paddingLeft: contentInsets.left,
              paddingRight: contentInsets.right,
            },
          ]}
        >
          <View pointerEvents="box-none" style={styles.track}>
            <View style={styles.closeButton}>
              <IosGlassSurface
                active={active}
                isDark={isDark}
                radius={SEARCH_BAR_HEIGHT / 2}
                solidColor={surfaceColor}
                solidBorderColor={borderColor}
              />

              <FastPressable
                onPress={onRequestClose}
                activateOnPressIn
                latencyLabel="quotes.search.close"
                unstable_pressDelay={0}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={closeLabel}
                style={styles.closePressable}
              >
                <RNAnimated.View needsOffscreenAlphaCompositing={false} style={{ opacity: closeIconOpacity }}>
                  <Ionicons name="close" size={19} color={textColor} />
                </RNAnimated.View>
              </FastPressable>
            </View>

            <RNAnimated.View
              needsOffscreenAlphaCompositing={false}
              style={[styles.bar, { left: barLeft, right: barRight }]}
            >
              <IosGlassSurface
                active={active}
                isDark={isDark}
                radius={SEARCH_BAR_HEIGHT / 2}
                solidColor={surfaceColor}
                solidBorderColor={open ? (isDark ? 'rgba(96,165,250,0.58)' : '#2563EB') : borderColor}
              />

              <View style={styles.barContent}>
                <View style={styles.barIconSlot}>
                  <Ionicons
                    name="search"
                    size={17}
                    color={value.length > 0 ? (isDark ? '#60A5FA' : '#2563EB') : mutedColor}
                  />
                </View>

                <View style={styles.field}>
                  {!open ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.input,
                        styles.inputPlaceholderFallback,
                        { color: value.length > 0 ? textColor : placeholderColor },
                      ]}
                    >
                      {value.length > 0 ? value : placeholder}
                    </Text>
                  ) : (
                    <TextInput
                      ref={inputRef}
                      value={value}
                      onChangeText={onChangeText}
                      style={[styles.input, { color: textColor }]}
                      placeholder={placeholder}
                      placeholderTextColor={placeholderColor}
                      selectionColor={isDark ? '#60A5FA' : '#2563EB'}
                      autoCapitalize={autoCapitalize}
                      autoCorrect={false}
                      autoFocus={AppState.currentState === 'active'}
                      maxFontSizeMultiplier={1.4}
                      returnKeyType="search"
                      keyboardAppearance={isDark ? 'dark' : 'light'}
                      underlineColorAndroid="transparent"
                    />
                  )}

                  <FastPressable
                    onPress={handleClear}
                    latencyLabel="quotes.search.clear"
                    disabled={value.length === 0}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={clearLabel}
                    style={[
                      styles.clearButton,
                      { backgroundColor: isDark ? 'rgba(255,255,255,0.11)' : '#E2E8F0' },
                      value.length === 0 && styles.clearButtonHidden,
                    ]}
                  >
                    <Ionicons name="close" size={13} color={isDark ? '#CBD5E1' : '#475569'} />
                  </FastPressable>
                </View>
              </View>
            </RNAnimated.View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The Quotes top bar together with its search field.
 *
 * It draws the top bar it is given. While `open` is true it also draws the search field on top of
 * that bar's row, with the grow and shrink animation described at the top of this file.
 */
export function QuotesHeaderSearch(props: QuotesHeaderSearchProps) {
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <QuotesHeaderSearchLegacyAndroid {...props} />;
  }
  return <QuotesHeaderSearchReanimated {...props} />;
}

function QuotesHeaderSearchReanimated({
  open,
  active,
  value,
  onChangeText,
  onRequestClose,
  placeholder,
  closeLabel,
  clearLabel,
  autoCapitalize = 'characters',
  inputRef: externalInputRef,
  isDark,
  textColor,
  mutedColor,
  placeholderColor,
  surfaceColor,
  borderColor,
  children,
}: QuotesHeaderSearchProps) {
  // How far the search is open: 0 = closed (only the top bar shows), 1 = fully open. This number
  // lives on the UI thread, so the animation stays smooth while prices keep ticking.
  const progress = useSharedValue(0);

  // The search layer stays on screen from the moment the search opens until the closing animation
  // has ended. `lingering` covers that last part, after `open` is already false.
  const [lingering, setLingering] = useState(open);
  if (open && !lingering) setLingering(true);
  const overlayMounted = open || lingering;

  // The text field, so it can be given the keyboard.
  const internalInputRef = useRef<TextInput>(null);
  const inputRef = externalInputRef ?? internalInputRef;

  // Width of the whole top bar. It is measured as soon as the bar is on screen, long before the
  // user can tap the search button.
  const [hostWidth, setHostWidth] = useState(0);
  const handleHostLayout = useCallback((event: LayoutChangeEvent) => {
    setHostWidth(event.nativeEvent.layout.width);
  }, []);

  // The padding around the top bar's row, and from it the width of that row.
  const contentInsets = useAppHeaderContentInsets();
  const rowWidth = Math.max(0, hostWidth - contentInsets.left - contentInsets.right);

  // Where the left edge of the field starts: the field begins as a circle at the right end of the
  // row, exactly on top of the search button. Keep it in a SharedValue so the first `onLayout`
  // measurement (0 -> width) never stops and recreates `barAnimatedStyle`'s Reanimated mapper
  // or drops an orphaned `RetainingSerializable` + `SerializableArray` to Hermes GC (`RTX5-MOBILE-B`).
  const collapsedLeft = Math.max(0, rowWidth - SEARCH_BAR_HEIGHT);
  const collapsedLeftShared = useSharedValue(collapsedLeft);
  const hasOpenedOnceRef = useRef(open);

  useEffect(() => {
    collapsedLeftShared.value = collapsedLeft;
  }, [collapsedLeft, collapsedLeftShared]);

  // Run the grow or shrink animation whenever the search opens or closes.
  useEffect(() => {
    if (open) {
      hasOpenedOnceRef.current = true;
      progress.value = withTiming(1, {
        duration: SEARCH_OPEN_MS,
        easing: Easing.out(Easing.poly(4)),
      });
      return undefined;
    }

    if (!hasOpenedOnceRef.current) {
      return undefined;
    }

    progress.value = withTiming(0, {
      duration: SEARCH_CLOSE_MS,
      easing: Easing.inOut(Easing.cubic),
    });

    // Take the search layer off screen once the field has shrunk back into the button.
    const timer = setTimeout(() => setLingering(false), SEARCH_CLOSE_MS + 60);
    return () => clearTimeout(timer);
  }, [open, progress]);

  // Cancel Reanimated shared values on unmount and Android backgrounding so no
  // active worklet mapper outlives teardown (`RTX5-MOBILE-B` / `RTX5-MOBILE-2K`).
  useEffect(() => {
    const stopAnimations = () => {
      cancelAnimation(progress);
      cancelAnimation(collapsedLeftShared);
    };
    const appStateSub = Platform.OS === 'android'
      ? AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          stopAnimations();
        }
      })
      : null;
    return () => {
      appStateSub?.remove();
      stopAnimations();
    };
  }, [collapsedLeftShared, progress]);

  // Opening gives the keyboard to the text field; closing takes it away again.
  useEffect(() => {
    if (!open) {
      inputRef.current?.blur();
      return undefined;
    }

    const frame = requestAnimationFrame(() => {
      if (AppState.currentState === 'active') {
        inputRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [inputRef, open]);

  // Android: the back button closes the search first. Only while Quotes is the visible screen, so
  // it never takes the back button away from another screen.
  useEffect(() => {
    if (Platform.OS !== 'android' || !open || !active) return undefined;

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onRequestClose();
      return true;
    });

    return () => subscription.remove();
  }, [active, onRequestClose, open]);

  // The small "clear text" button empties the field and keeps the keyboard open.
  const handleClear = useCallback(() => {
    onChangeText('');
  }, [onChangeText]);

  // The top bar fades out during the first half of the opening.
  const headerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.45], [1, 0], Extrapolation.CLAMP),
  }));

  // The field: its left edge travels from the search button to the left end of the row, and its
  // right edge moves away from the close button, which then shows next to it.
  const barAnimatedStyle = useAnimatedStyle(() => ({
    left: collapsedLeftShared.value * (1 - progress.value),
    right: (SEARCH_BAR_HEIGHT + SEARCH_CLOSE_GAP) * progress.value,
  }));

  // The text field and the X icon fade in during the second half.
  const fieldAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.35, 1], [0, 1], Extrapolation.CLAMP),
  }));
  const closeIconAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.3, 0.85], [0, 1], Extrapolation.CLAMP),
  }));

  return (
    // The top bar and, on top of it, the search layer.
    <View onLayout={handleHostLayout}>
      {/* The normal top bar. While the search is open it is hidden and takes no touches. */}
      <Animated.View
        pointerEvents={open ? 'none' : 'auto'}
        needsOffscreenAlphaCompositing={false}
        style={headerAnimatedStyle}
      >
        {children}
      </Animated.View>

      {/* The search layer. It covers the top bar and uses the same padding, so the field sits
          exactly on the bar's row. While it shrinks away it takes no touches. */}
      {overlayMounted ? (
        <View
          pointerEvents={open ? 'box-none' : 'none'}
          style={[
            styles.overlay,
            {
              paddingTop: contentInsets.top,
              paddingBottom: contentInsets.bottom,
              paddingLeft: contentInsets.left,
              paddingRight: contentInsets.right,
            },
          ]}
        >
          <View pointerEvents="box-none" style={styles.track}>
            {/* The round close (X) button at the right end. It starts hidden behind the field and
                shows as the field's right edge moves away. */}
            <View style={styles.closeButton}>
              <IosGlassSurface
                active={active}
                isDark={isDark}
                radius={SEARCH_BAR_HEIGHT / 2}
                solidColor={surfaceColor}
                solidBorderColor={borderColor}
              />

              <FastPressable
                onPress={onRequestClose}
                activateOnPressIn={Platform.OS !== 'ios'}
                latencyLabel="quotes.search.close"
                unstable_pressDelay={0}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={closeLabel}
                style={styles.closePressable}
              >
                <Animated.View needsOffscreenAlphaCompositing={false} style={closeIconAnimatedStyle}>
                  <Ionicons name="close" size={19} color={textColor} />
                </Animated.View>
              </FastPressable>
            </View>

            {/* The search field. */}
            <Animated.View needsOffscreenAlphaCompositing={false} style={[styles.bar, barAnimatedStyle]}>
              <IosGlassSurface
                active={active}
                isDark={isDark}
                radius={SEARCH_BAR_HEIGHT / 2}
                solidColor={surfaceColor}
                solidBorderColor={open ? (isDark ? 'rgba(96,165,250,0.58)' : '#2563EB') : borderColor}
              />

              <View style={styles.barContent}>
                {/* The magnifier. At the start it sits exactly on the search button's own icon,
                    then it rides with the left edge of the field. */}
                <View style={styles.barIconSlot}>
                  <Ionicons
                    name="search"
                    size={17}
                    color={value.length > 0 ? (isDark ? '#60A5FA' : '#2563EB') : mutedColor}
                  />
                </View>

                {/* On Android, avoid animating opacity (0..1) directly around ReactEditText and unmount
                    TextInput during the closing shrink so HWUI never allocates a hardware layer for
                    ReactEditText while Chromium WebView EGL context may be resetting (`RTX5-MOBILE-2M`). */}
                <Animated.View
                  needsOffscreenAlphaCompositing={false}
                  style={Platform.OS === 'android' ? styles.field : [styles.field, fieldAnimatedStyle]}
                >
                  {/* Search field. It types capital letters and does not auto-correct. */}
                  {Platform.OS === 'android' && !open ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.input,
                        styles.inputPlaceholderFallback,
                        { color: value.length > 0 ? textColor : placeholderColor },
                      ]}
                    >
                      {value.length > 0 ? value : placeholder}
                    </Text>
                  ) : (
                    <TextInput
                      ref={inputRef}
                      value={value}
                      onChangeText={onChangeText}
                      style={[styles.input, { color: textColor }, { outlineStyle: 'none' } as any]}
                      placeholder={placeholder}
                      placeholderTextColor={placeholderColor}
                      selectionColor={isDark ? '#60A5FA' : '#2563EB'}
                      autoCapitalize={autoCapitalize}
                      autoCorrect={false}
                      autoFocus={AppState.currentState === 'active'}
                      // Large system text sizes stop growing here, so the text stays inside the field.
                      maxFontSizeMultiplier={1.4}
                      returnKeyType="search"
                      keyboardAppearance={isDark ? 'dark' : 'light'}
                      underlineColorAndroid="transparent"
                    />
                  )}

                  {/* Tactile circular Clear (x) button. It is hidden and disabled while empty. */}
                  <FastPressable
                    onPress={handleClear}
                    latencyLabel="quotes.search.clear"
                    disabled={value.length === 0}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={clearLabel}
                    style={[
                      styles.clearButton,
                      { backgroundColor: isDark ? 'rgba(255,255,255,0.11)' : '#E2E8F0' },
                      value.length === 0 && styles.clearButtonHidden,
                    ]}
                  >
                    <Ionicons name="close" size={13} color={isDark ? '#CBD5E1' : '#475569'} />
                  </FastPressable>
                </Animated.View>
              </View>
            </Animated.View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

// Styles of the search layer.
const styles = StyleSheet.create({
  // Covers the whole top bar. The padding (set in the component) leaves just the bar's row, and
  // the track is centered in it, like the bar's own buttons.
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
  },

  // The strip that holds the field and the close button.
  track: {
    height: SEARCH_BAR_HEIGHT,
  },

  // The search field. Its left and right edges are set by the animation.
  bar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
  },

  // The row inside the field: magnifier, text field, clear button. Anything that does not fit
  // while the field is still small is cut off at the rounded edge.
  barContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: SEARCH_BAR_HEIGHT / 2,
    overflow: 'hidden',
  },

  // A square slot the size of the collapsed field, so the magnifier is centered in the circle.
  barIconSlot: {
    width: SEARCH_BAR_HEIGHT,
    height: SEARCH_BAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // The text field with its clear button.
  field: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 12,
  },

  input: {
    flex: 1,
    minWidth: 0,
    height: SEARCH_BAR_HEIGHT,
    paddingVertical: 0,
    paddingHorizontal: 0,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: -0.1,
  },

  inputPlaceholderFallback: {
    textAlignVertical: 'center',
    lineHeight: SEARCH_BAR_HEIGHT,
  },

  clearButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },

  clearButtonHidden: {
    opacity: 0,
  },

  // The round close button, fixed at the right end of the track.
  closeButton: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: SEARCH_BAR_HEIGHT,
    height: SEARCH_BAR_HEIGHT,
  },

  closePressable: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
