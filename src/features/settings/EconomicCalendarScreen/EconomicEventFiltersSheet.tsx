// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/EconomicEventFiltersSheet.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the slide-up "Event Filters" bottom sheet for the Economic Calendar,
// letting traders choose which impact levels (High, Medium, Low) and whether
// Bank Holidays should appear in the calendar list.
//
// HOW IT WORKS:
// - Stays mounted inside the calendar screen and exposes `open()` / `close()`
//   imperative methods via forwardRef so opening the sheet never forces the
//   long event list underneath to re-render.
// - Animates smoothly on the native thread (`useNativeDriver: true`), respects
//   the device's "Reduce Motion" accessibility setting, handles Android hardware
//   Back presses, and only passes the chosen filters back to the parent once
//   the user taps "Apply Filters".
//
// WORDS USED:
// - Draft selections: Temporary checkbox state held inside the sheet so changes
//   can be discarded if the user taps the backdrop instead of Apply.
// - Native driver: Runs slide/fade animations directly on the native UI thread
//   for 60fps smoothness even while JavaScript is busy.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Dimensions,
  Easing,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ImpactLevel } from '../../../api/economicCalendar';
import { useTranslation } from '../../../i18n/useTranslation';
import { useActiveOrDeferredThemeMode } from '../../../state/themeMode';
import { FastPressable } from '../../../ui/components/FastPressable';
import { GDark, GLight } from '../../../ui/theme/glass';
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';
import { IMPACT_CONFIG, IMPACT_FILTERS } from './eventHelpers';
import { makeEconomicCalendarStyles } from './styles';

// Ignore the open-frame touch so the same finger cannot dismiss immediately.
const EVENT_FILTER_OPEN_GUARD_MS = 220;
const FILTER_APPLY_GRADIENT_LIGHT = ['#2563EB', '#1D4ED8'] as const;
const FILTER_APPLY_GRADIENT_START = { x: 0, y: 0 } as const;
const FILTER_APPLY_GRADIENT_END = { x: 1, y: 0 } as const;
const FILTER_SIGNAL_BARS = [5, 9, 13] as const;
const FILTER_SIGNAL_COUNTS: Record<Exclude<ImpactLevel, 'holiday'>, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

// Imperative handle and props for opening/closing the retained Event Filters bottom sheet.
export type EconomicEventFiltersSheetHandle = {
  open: () => void;
  close: () => void;
};

type EconomicEventFiltersSheetProps = {
  selectedImpacts: ReadonlySet<ImpactLevel>;
  onApply: (nextImpacts: Set<ImpactLevel>) => void;
};

/**
 * Retained multi-select filter sheet. It owns visibility and draft selections
 * so opening, closing, and toggling filters do not rebuild the calendar rows
 * behind it. The parent receives one update only after Apply is pressed.
 *
 * The host stays mounted and measured behind a React-owned visibility barrier.
 * Opening starts native-driven motion on touch-down without creating a native
 * popup window or rebuilding the calendar. Only the card's translation and the
 * separate backdrop's opacity animate; the card remains opaque and full-size.
 */
export const EconomicEventFiltersSheet = React.memo(React.forwardRef<
  EconomicEventFiltersSheetHandle,
  EconomicEventFiltersSheetProps
>(function EconomicEventFiltersSheet({ selectedImpacts, onApply }, ref) {
  // Theme state (deferred while hidden to avoid offscreen repaints), cached styles, and local draft set.
  const [visible, setVisible] = useState(false);
  const sheetThemeMode = useActiveOrDeferredThemeMode(visible, 760);
  const isDark = sheetThemeMode === 'dark';
  const T = isDark ? GDark : GLight;
  const styles = React.useMemo(
    () => makeEconomicCalendarStyles(T, isDark),
    [T, isDark],
  );

  const darkApplyGradientColors = React.useMemo(
    () => [T.accent, T.trading.buy.active] as const,
    [T.accent, T.trading.buy.active],
  );

  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [draftImpacts, setDraftImpacts] = useState<Set<ImpactLevel>>(
    () => new Set(selectedImpacts),
  );

  // Refs for native-driver slide/fade animations, motion generation counter, and OS Reduce Motion flag.
  const visibleRef = useRef(false);
  const closingRef = useRef(false);
  const hostRef = useRef<View>(null);
  const sheetHeightRef = useRef(windowHeight || Dimensions.get('window').height);
  const translateY = useRef(new Animated.Value(sheetHeightRef.current)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const motionRef = useRef<Animated.CompositeAnimation | null>(null);
  const motionGenerationRef = useRef(0);
  const reduceMotionRef = useRef(false);

  // Keep parked offscreen sheet height synced across iPhone portrait/landscape rotation and iPad Split View.
  useEffect(() => {
    if (windowHeight > 0 && windowHeight !== sheetHeightRef.current) {
      sheetHeightRef.current = windowHeight;
      if (!visibleRef.current) {
        translateY.setValue(windowHeight);
      }
    }
  }, [translateY, windowHeight]);
  const selectedImpactsRef = useRef(selectedImpacts);
  selectedImpactsRef.current = selectedImpacts;
  const openedAtRef = useRef(0);
  const backdropColor = isDark ? 'rgba(0,0,0,0.72)' : 'rgba(0,0,0,0.3)';

  // Immediately stops any animation, hides the overlay natively, parks it offscreen, and resets draft filters.
  const hideNow = useCallback(() => {
    ++motionGenerationRef.current;
    motionRef.current?.stop();
    motionRef.current = null;
    visibleRef.current = false;
    closingRef.current = false;
    try {
      hostRef.current?.setNativeProps({
        pointerEvents: 'none',
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
        style: { opacity: 0 },
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }

    translateY.setValue(sheetHeightRef.current);
    backdropOpacity.setValue(0);
    setVisible(false);
    setDraftImpacts(new Set(selectedImpactsRef.current));
  }, [backdropOpacity, translateY]);

  // Copies current parent filters into the draft set and slides the sheet up immediately on the native thread.
  const open = useCallback(() => {
    if (visibleRef.current) return;
    const reopening = closingRef.current;
    ++motionGenerationRef.current;
    motionRef.current?.stop();
    motionRef.current = null;
    closingRef.current = false;
    if (!reopening) {
      translateY.setValue(sheetHeightRef.current);
      backdropOpacity.setValue(0);
    }

    visibleRef.current = true;
    openedAtRef.current = Date.now();
    setDraftImpacts(new Set(selectedImpactsRef.current));
    setVisible(true);

    // Install the parked pose before revealing the measured native host.
    // Motion starts in this tap's JS turn, without waiting for a React effect.
    if (reduceMotionRef.current) {
      translateY.setValue(0);
      backdropOpacity.setValue(1);
    } else {
      motionRef.current = Animated.parallel([
        Animated.timing(translateY, {
          toValue: 0, duration: 210, easing: Easing.out(Easing.cubic), useNativeDriver: true,
        }),
        Animated.timing(backdropOpacity, {
          toValue: 1, duration: 150, easing: Easing.out(Easing.cubic), useNativeDriver: true,
        }),
      ]);

      motionRef.current.start();
    }

    try {
      hostRef.current?.setNativeProps({
        pointerEvents: 'box-none',
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
        importantForAccessibility: 'auto',
        style: { opacity: 1 },
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
  }, [backdropOpacity, translateY]);

  // Slides the sheet back down and calls hideNow once the exit animation finishes.
  const dismiss = useCallback(() => {
    if (!visibleRef.current || closingRef.current) return false;
    visibleRef.current = false;
    closingRef.current = true;
    const generation = ++motionGenerationRef.current;
    motionRef.current?.stop();

    // Release touch interception immediately on exit (`pointerEvents: 'none'`): outgoing
    // controls still cannot submit twice, and if iOS drops the exit animation callback,
    // the zIndex: 10000 overlay can never remain blocking taps or scrolling underneath.
    if (Platform.OS === 'ios') {
      hostRef.current?.setNativeProps({ pointerEvents: 'none', accessibilityElementsHidden: true });
    } else {
      try {
        hostRef.current?.setNativeProps({ pointerEvents: 'none' });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }
    if (reduceMotionRef.current) {
      hideNow();
      return true;
    }

    motionRef.current = Animated.parallel([
      Animated.timing(translateY, {
        toValue: sheetHeightRef.current, duration: 140, easing: Easing.in(Easing.cubic), useNativeDriver: true,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 0, duration: 120, easing: Easing.out(Easing.cubic), useNativeDriver: true,
      }),
    ]);

    motionRef.current.start(({ finished }) => {
      if (generation !== motionGenerationRef.current || visibleRef.current) return;
      if (!finished) {
        translateY.setValue(sheetHeightRef.current);
        backdropOpacity.setValue(0);
      }
      hideNow();
    });

    return true;
  }, [backdropOpacity, hideNow, translateY]);

  // Clear any mid-dismiss state on iOS inactive/background transitions and re-assert
  // `pointerEvents: 'none'` on foreground resume when closed.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      if (visibleRef.current || closingRef.current) {
        hideNow();
      }
      return;
    }
    if (Platform.OS === 'ios' && !visibleRef.current && !closingRef.current) {
      try {
        hostRef.current?.setNativeProps({
          pointerEvents: 'none',
          accessibilityElementsHidden: true,
          importantForAccessibility: 'no-hide-descendants',
          style: { opacity: 0 },
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }
  }), [hideNow]);

  // Records the measured sheet card height so closed offscreen translation matches the exact card size.
  const handleCardLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    if (!Number.isFinite(height) || height <= 0) return;
    sheetHeightRef.current = height;
    if (!visibleRef.current && !closingRef.current) translateY.setValue(height);
  }, [translateY]);

  useImperativeHandle(ref, () => ({ open, close: hideNow }), [hideNow, open]);

  // Keep draft selections synced with parent props while the sheet is closed.
  useEffect(() => {
    if (!visibleRef.current && !closingRef.current) {
      setDraftImpacts(new Set(selectedImpacts));
    }
  }, [selectedImpacts]);

  // Read and subscribe to the OS "Reduce Motion" accessibility preference to snap instead of animating.
  useEffect(() => {
    let active = true;
    let preferenceChanged = false;
    const updateReducedMotion = (enabled: boolean) => {
      if (!active) return;
      reduceMotionRef.current = enabled;
      if (!enabled) return;
      if (closingRef.current) { hideNow(); return; }
      if (!visibleRef.current) return;
      ++motionGenerationRef.current;
      motionRef.current?.stop();
      motionRef.current = null;
      translateY.setValue(0);
      backdropOpacity.setValue(1);
    };

    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (!preferenceChanged) updateReducedMotion(enabled);
    }).catch(() => undefined);

    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      preferenceChanged = true;
      updateReducedMotion(enabled);
    });

    return () => { active = false; subscription.remove(); };
  }, [backdropOpacity, hideNow, translateY]);

  // Stop any running animation and reset native visibility when the component unmounts.
  useEffect(() => () => {
    ++motionGenerationRef.current;
    motionRef.current?.stop();
    visibleRef.current = false;
    closingRef.current = false;
    hostRef.current?.setNativeProps({ pointerEvents: 'none', style: { opacity: 0 } });
  }, []);

  // Intercept Android hardware Back presses while the filter sheet is open or animating closed.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (closingRef.current) return true;
      if (!visibleRef.current) return false;
      dismiss();

      return true;
    });

    return () => subscription.remove();
  }, [dismiss]);

  // Toggles an impact level or Bank Holidays inside the sheet's temporary draft set.
  const toggleDraftImpact = useCallback((impact: ImpactLevel) => {
    if (!visibleRef.current || closingRef.current) return;
    setDraftImpacts((current) => {
      const next = new Set(current);
      if (next.has(impact)) next.delete(impact);
      else next.add(impact);

      return next;
    });
  }, []);

  // Dismisses the sheet when tapping the dimmed backdrop (ignoring accidental taps right after opening).
  const handleBackdropPress = useCallback(() => {
    if (Date.now() - openedAtRef.current < EVENT_FILTER_OPEN_GUARD_MS) return;
    dismiss();
  }, [dismiss]);

  // Dismisses the sheet and passes the chosen draft impact filters up to EconomicCalendarScreen.
  const handleApply = useCallback(() => {
    const nextImpacts = new Set(draftImpacts);
    if (dismiss()) onApply(nextImpacts);
  }, [draftImpacts, dismiss, onApply]);

  return (
    <View
      ref={hostRef}
      pointerEvents={visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!visible}
      accessibilityViewIsModal={visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.filterSheetHost,
        visible ? null : styles.filterSheetHostHidden,
      ]}
      testID="economic-event-filters-sheet-host"
    >
      <View
        pointerEvents={visible ? 'box-none' : 'none'}
        style={styles.filterSheetAnimatedHost}
      >
        <View style={styles.modalOverlay} testID="economic-event-filters-sheet">
          {/* Backdrop is a sibling of the sheet — never parent opacity of the card. */}
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              { backgroundColor: backdropColor },
              { opacity: backdropOpacity },
            ]}
          />
          <FastPressable
            style={StyleSheet.absoluteFillObject}
            onPress={handleBackdropPress}
            activateOnPressIn
            activateOnTouchStart
            latencyLabel="economicCalendar.filters.dismiss"
            unstable_pressDelay={0}
          />

          {/* Animated bottom sheet card: header, Impact Level pills, Bank Holidays switch, and Apply button */}
          <Animated.View
            collapsable={false}
            style={[
              styles.modalCard,
              {
                width: '100%',
                maxWidth: 520,
                alignSelf: 'center',
                maxHeight: Math.max(220, windowHeight - insets.top - 24),
                paddingBottom: Math.max(insets.bottom, 16) + 12,
                paddingLeft: 20 + insets.left,
                paddingRight: 20 + insets.right,
              },
              { transform: [{ translateY }] },
            ]}
            onLayout={handleCardLayout}
            testID="economic-event-filters-card"
          >
            <ScrollView
              bounces={false}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
            >
              <View style={styles.modalHeader}>
                <View style={styles.modalHandle} />
                <Text style={styles.modalTitle}>{t('Event Filters')}</Text>
                <Text style={styles.modalSub}>{t('Customize which events appear')}</Text>
              </View>

              {/* Impact level multi-select row (High, Medium, Low) */}
              <Text style={styles.modalGroupTitle}>{t('IMPACT LEVEL')}</Text>
              <View style={styles.modalImpactRow}>
                {IMPACT_FILTERS.map((impact) => {
                  const config = IMPACT_CONFIG[impact];
                  const isActive = draftImpacts.has(impact);
                  const activeBars = impact === 'holiday' ? 0 : FILTER_SIGNAL_COUNTS[impact];
                  const toneColor =
                    impact === 'high'
                      ? (T.trading?.loss ?? config.color)
                      : impact === 'medium'
                        ? (isDark ? config.color : '#D97706')
                        : impact === 'low'
                          ? (isDark ? T.accent : (T.trading?.buy?.primary ?? T.accent))
                          : config.color;
                  const activeBorderColor = isDark
                    ? `${toneColor}66`
                    : (impact === 'high' ? '#FCA5A5' : impact === 'medium' ? '#FCD34D' : '#93C5FD');
                  const activeBgColor = isDark
                    ? `${toneColor}16`
                    : (impact === 'high' ? '#FEF2F2' : impact === 'medium' ? '#FFFBEB' : '#EFF6FF');
                  const activeLabelColor = isDark
                    ? toneColor
                    : (impact === 'high' ? '#B91C1C' : impact === 'medium' ? '#B45309' : '#1D4ED8');

                  return (
                    <FastPressable
                      key={impact}
                      style={[
                        styles.modalImpactBtn,
                        isActive && {
                          borderColor: activeBorderColor,
                          backgroundColor: activeBgColor,
                        },
                      ]}
                      onPress={() => toggleDraftImpact(impact)}
                      activateOnPressIn={Platform.OS !== 'ios'}
                      latencyLabel={`economicCalendar.filters.${impact}`}
                      unstable_pressDelay={0}
                    >
                      <View style={styles.modalImpactIndicator}>
                        {FILTER_SIGNAL_BARS.map((barHeight, barIdx) => (
                          <View
                            key={barHeight}
                            style={{
                              width: 3,
                              height: barHeight,
                              borderRadius: 1.5,
                              backgroundColor:
                                barIdx < activeBars
                                  ? (isActive ? toneColor : isDark ? 'rgba(255,255,255,0.28)' : '#64748B')
                                  : (isDark ? 'rgba(255,255,255,0.12)' : '#DCE3EE'),
                            }}
                          />
                        ))}
                      </View>
                      <Text style={[styles.modalImpactLabel, isActive && { color: activeLabelColor }]}>
                        {t(config.label)}
                      </Text>
                    </FastPressable>
                  );
                })}
              </View>

              {/* Bank Holidays inclusion toggle */}
              <Text style={styles.modalGroupTitle}>{t('OTHER')}</Text>
              <FastPressable
                style={[
                  styles.modalToggleRow,
                  draftImpacts.has('holiday') && styles.modalToggleRowActive,
                ]}
                onPress={() => toggleDraftImpact('holiday')}
                activateOnPressIn={Platform.OS !== 'ios'}
                latencyLabel="economicCalendar.filters.holiday"
                unstable_pressDelay={0}
              >
                <View style={styles.modalToggleIconWrap}>
                  <Ionicons name="calendar" size={16} color={isDark ? T.accent : (T.trading?.buy?.primary ?? T.accent)} />
                </View>
                <Text style={styles.modalToggleLabel}>{t('Show Bank Holidays')}</Text>
                <View style={[styles.modalToggle, draftImpacts.has('holiday') && styles.modalToggleOn]}>
                  <View
                    style={[
                      styles.modalToggleThumb,
                      draftImpacts.has('holiday') && styles.modalToggleThumbOn,
                    ]}
                  />
                </View>
              </FastPressable>

              {/* Primary gradient Apply Filters button */}
              <FastPressable
                style={styles.modalDoneBtn}
                onPress={handleApply}
                activateOnPressIn={Platform.OS !== 'ios'}
                activateOnTouchStart={Platform.OS !== 'ios'}
                latencyLabel="economicCalendar.filters.apply"
                unstable_pressDelay={0}
              >
                <LinearGradient
                  colors={isDark ? darkApplyGradientColors : FILTER_APPLY_GRADIENT_LIGHT}
                  start={FILTER_APPLY_GRADIENT_START}
                  end={FILTER_APPLY_GRADIENT_END}
                  style={[StyleSheet.absoluteFillObject, { borderRadius: 12 }]}
                />
                <Text style={styles.modalDoneBtnText}>{t('Apply Filters')}</Text>
              </FastPressable>
            </ScrollView>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}));
