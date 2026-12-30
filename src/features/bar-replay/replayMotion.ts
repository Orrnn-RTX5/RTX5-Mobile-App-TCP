/**
 * Shared native-driver entrance/exit motion tokens and hooks for Bar Replay UI.
 *
 * Mirrors `ChartTimeframePickerSheet.tsx` timing & easing curves so Bar Replay
 * opens, closes, expands, and presents sheets/dialogs with the exact same calm,
 * 60/120fps native-driver feel on both Android and iOS — with zero Reanimated
 * worklet overhead on legacy Android Build #102 and zero Modal double-fade lag.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing } from 'react-native';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';

// Core motion timings matching ChartTimeframePickerSheet.tsx.
export const REPLAY_BACKDROP_ENTER_DURATION_MS = 200;
export const REPLAY_ENTER_DURATION_MS = 215;
export const REPLAY_EXIT_DURATION_MS = 150;

// Subtle, restrained spatial offsets (senior product craft — never bouncy or exaggerated).
export const REPLAY_DOCK_HIDDEN_TRANSLATE_Y = 16;
export const REPLAY_SHEET_HIDDEN_TRANSLATE_Y = 18;
export const REPLAY_EXPAND_HIDDEN_TRANSLATE_Y = 10;
export const REPLAY_CARD_HIDDEN_SCALE = 0.95;
export const REPLAY_CARD_HIDDEN_TRANSLATE_Y = 6;
export const REPLAY_SCISSORS_HIDDEN_SCALE = 0.88;
export const REPLAY_PILL_HIDDEN_TRANSLATE_Y = 6;
export const REPLAY_NOTICE_HIDDEN_TRANSLATE_Y = 6;

export interface ReplayPresenceOptions {
  enterDurationMs?: number;
  exitDurationMs?: number;
  /** Snap immediately to resting state when the app backgrounds/suspends. */
  snapOnSuspend?: boolean;
  onExited?: () => void;
}

/**
 * Native-driver presence transition hook:
 * - Mounts immediately on `visible: true` starting from `progress = 0` (zero Frame-0 flash)
 *   and eases smoothly to `1` with `Easing.out(Easing.cubic)`.
 * - Keeps mounted during `visible: false` exit (`1 -> 0`, `Easing.in(Easing.quad)`) so callers
 *   can release touches immediately (`pointerEvents="none"`) and fade/glide out cleanly.
 * - Handles rapid close -> reopen mid-flight seamlessly without resetting or snapping.
 */
export function useReplayPresenceAnimation(
  visible: boolean,
  options?: ReplayPresenceOptions,
): {
  mounted: boolean;
  progress: Animated.Value;
} {
  const enterDurationMs = options?.enterDurationMs ?? REPLAY_ENTER_DURATION_MS;
  const exitDurationMs = options?.exitDurationMs ?? REPLAY_EXIT_DURATION_MS;
  const snapOnSuspend = options?.snapOnSuspend ?? true;

  const [mounted, setMounted] = useState(visible);
  const progress = useRef(new Animated.Value(0)).current;
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const tokenRef = useRef(0);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const onExitedRef = useRef(options?.onExited);
  onExitedRef.current = options?.onExited;

  useEffect(() => {
    if (visible && !mounted) {
      setMounted(true);
    }
  }, [mounted, visible]);

  useEffect(() => {
    if (!mounted) return;

    activeAnimRef.current?.stop();
    activeAnimRef.current = null;
    tokenRef.current += 1;
    const token = tokenRef.current;

    const anim = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? enterDurationMs : exitDurationMs,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: true,
    });

    activeAnimRef.current = anim;
    anim.start(({ finished }) => {
      if (tokenRef.current !== token) return;
      activeAnimRef.current = null;
      if (!finished) {
        progress.setValue(visibleRef.current ? 1 : 0);
      }
      if (!visibleRef.current) {
        setMounted(false);
        onExitedRef.current?.();
      }
    });
  }, [enterDurationMs, exitDurationMs, mounted, progress, visible]);

  useEffect(() => {
    if (!snapOnSuspend) return undefined;
    return registerInteractionLifecycleHandler((phase) => {
      if (phase !== 'suspend') return;
      activeAnimRef.current?.stop();
      activeAnimRef.current = null;
      tokenRef.current += 1;
      progress.setValue(visibleRef.current ? 1 : 0);
      if (!visibleRef.current) {
        setMounted(false);
      }
    });
  }, [progress, snapOnSuspend]);

  useEffect(() => () => {
    activeAnimRef.current?.stop();
    activeAnimRef.current = null;
    tokenRef.current += 1;
  }, []);

  return { mounted: visible || mounted, progress };
}

/**
 * Native-driver modal backdrop + centered card settle animation mirroring
 * `ChartTimeframePickerSheet.tsx` (`200ms` backdrop / `215ms` card `0.95 -> 1` + `6dp -> 0`
 * cubic-out on open; `150ms` quad-in on close).
 */
export function useReplayModalCardAnimation(
  visible: boolean,
  variant: 'card' | 'sheet' = 'card',
): {
  mounted: boolean;
  backdropOpacity: Animated.Value;
  contentAnimatedStyle: {
    opacity: Animated.Value;
    transform: Array<
      | { translateY: Animated.AnimatedInterpolation<number> }
      | { scale: Animated.AnimatedInterpolation<number> }
    >;
  };
} {
  const [mounted, setMounted] = useState(visible);
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const contentProgress = useRef(new Animated.Value(0)).current;
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const tokenRef = useRef(0);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    if (visible && !mounted) {
      setMounted(true);
    }
  }, [mounted, visible]);

  useEffect(() => {
    if (!mounted) return;

    activeAnimRef.current?.stop();
    activeAnimRef.current = null;
    tokenRef.current += 1;
    const token = tokenRef.current;

    const anim = visible
      ? Animated.parallel([
          Animated.timing(backdropOpacity, {
            toValue: 1,
            duration: REPLAY_BACKDROP_ENTER_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(contentProgress, {
            toValue: 1,
            duration: REPLAY_ENTER_DURATION_MS,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ])
      : Animated.parallel([
          Animated.timing(backdropOpacity, {
            toValue: 0,
            duration: REPLAY_EXIT_DURATION_MS,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(contentProgress, {
            toValue: 0,
            duration: REPLAY_EXIT_DURATION_MS,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
          }),
        ]);

    activeAnimRef.current = anim;
    anim.start(({ finished }) => {
      if (tokenRef.current !== token) return;
      activeAnimRef.current = null;
      if (!finished) {
        const target = visibleRef.current ? 1 : 0;
        backdropOpacity.setValue(target);
        contentProgress.setValue(target);
      }
      if (!visibleRef.current) {
        setMounted(false);
      }
    });
  }, [backdropOpacity, contentProgress, mounted, visible]);

  useEffect(
    () =>
      registerInteractionLifecycleHandler((phase) => {
        if (phase !== 'suspend') return;
        activeAnimRef.current?.stop();
        activeAnimRef.current = null;
        tokenRef.current += 1;
        const target = visibleRef.current ? 1 : 0;
        backdropOpacity.setValue(target);
        contentProgress.setValue(target);
        if (!visibleRef.current) {
          setMounted(false);
        }
      }),
    [backdropOpacity, contentProgress],
  );

  useEffect(() => () => {
    activeAnimRef.current?.stop();
    activeAnimRef.current = null;
    tokenRef.current += 1;
  }, []);

  const contentAnimatedStyle = useMemo(() => {
    if (variant === 'sheet') {
      return {
        opacity: contentProgress,
        transform: [
          {
            translateY: contentProgress.interpolate({
              inputRange: [0, 1],
              outputRange: [REPLAY_SHEET_HIDDEN_TRANSLATE_Y, 0],
            }),
          },
        ],
      };
    }
    return {
      opacity: contentProgress,
      transform: [
        {
          translateY: contentProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [REPLAY_CARD_HIDDEN_TRANSLATE_Y, 0],
          }),
        },
        {
          scale: contentProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [REPLAY_CARD_HIDDEN_SCALE, 1],
          }),
        },
      ],
    };
  }, [contentProgress, variant]);

  return {
    mounted: visible || mounted,
    backdropOpacity,
    contentAnimatedStyle,
  };
}
