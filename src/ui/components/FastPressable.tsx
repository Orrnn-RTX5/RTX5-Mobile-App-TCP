// =============================================================================
// FILE: src/ui/components/FastPressable.tsx
// PURPOSE: Low-latency, zero-rerender pressable button wrapper used throughout
//   the RTX5 trading UI in place of React Native's stock `Pressable`.
// UI ROLE:
//   - Eliminates React Native's ~130ms default press-recognition delay via
//     `unstable_pressDelay={0}`.
//   - Supports `activateOnPressIn` (fires `onPress` on the first press-in frame
//     while still negotiating touch ownership with scrollable lists) and
//     `activateOnTouchStart` (fires on raw touch-down for fixed toolbars/headers).
//   - Stores all caller callbacks in refs so inline arrow functions passed by
//     parent renders never rebind native responder handlers mid-tap.
//   - Automatically records action latency diagnostics (`scheduleActionLatencyCheck`)
//     and optional Terminal Journal entries (`recordAppActionJournalEvent`).
// =============================================================================

// Import React, `memo` (to avoid unnecessary wrapper re-renders), and `useCallback` (for stable event handlers).
import React, { memo, useCallback } from 'react';

// Import foreground interaction lifecycle state and reset listener registration so background/resume cycles clear stuck touch guards.
import { interactionLifecycle, registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';

// Import React Native's `Platform`, `Pressable` component, and touch responder event/prop types.
import {
  Platform,
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
} from 'react-native';

// Import high-resolution timestamp helper, guard reset window constant, and frame latency budget checker.
import {
  getInteractionNow,
  FAST_PRESS_GUARD_RESET_MS,
  scheduleActionLatencyCheck,
} from '../../utils/actionLatency';

// Import terminal journal logger and types so user taps can optionally record audit entries in the Journal tab.
import {
  recordAppActionJournalEvent,
  type TerminalJournalLevel,
  type TerminalJournalSource,
} from '../../state/terminalJournalState';

// Generic callback signature for press/touch events accepted by `FastPressable`.
type FastPressCallback = (event: any) => void;

// Props contract extending React Native's `PressableProps` with early-activation flags, latency labels, and journal audit metadata.
type FastPressableProps = Omit<
  PressableProps,
  | 'onLongPress'
  | 'onPress'
  | 'onPressIn'
  | 'onPressOut'
  | 'onResponderGrant'
  | 'onStartShouldSetResponder'
  | 'onTouchStart'
> & {
  // Optional long-press callback.
  onLongPress?: null | FastPressCallback;

  // Primary tap action callback (fired on press-release by default, or earlier when `activateOnPressIn` / `activateOnTouchStart` is enabled).
  onPress?: null | FastPressCallback;

  // Optional press-in callback fired when pressability recognizes touch down.
  onPressIn?: null | FastPressCallback;

  // Optional press-out callback fired when the finger lifts or leaves the retention area.
  onPressOut?: null | FastPressCallback;

  // Optional low-level responder grant callback.
  onResponderGrant?: null | FastPressCallback;

  // Optional predicate deciding whether this view should claim responder status on touch start.
  onStartShouldSetResponder?: null | ((event: FastPressEvent) => boolean);

  // Optional raw touch-start callback fired before Pressability negotiation.
  onTouchStart?: null | FastPressCallback;

  // Optional diagnostic label identifying this button in UI latency telemetry (`UiInteractionDiagnosticsOverlay`).
  latencyLabel?: string;

  // Optional custom latency budget (in ms) before a slow-action warning is recorded.
  latencyBudgetMs?: number;

  // Optional human-readable message logged to the Terminal Journal whenever this control is activated.
  journalActionLabel?: string;

  // Optional journal category source (defaults to `'Actions'`).
  journalActionSource?: TerminalJournalSource;

  // Optional journal severity level (defaults to `'info'`).
  journalActionLevel?: TerminalJournalLevel;

  /**
   * When true, fires the `onPress` action at the earliest possible moment
   * (onPressIn) rather than waiting for the full press-release cycle.
   *
   * Uses Pressable internally (not raw View responder) so it correctly
   * negotiates touch ownership with ScrollView, GestureHandler, and other
   * gesture systems — avoiding the silent touch-drop bug on Android that
   * raw View responders cause inside scrollable containers.
   */
  activateOnPressIn?: boolean;

  /**
   * For non-scrollable toolbar/dropdown launchers that sit above native
   * surfaces, fire on the touch-down event before Pressability negotiates
   * the press. Do not use for scrollable list rows.
   */
  activateOnTouchStart?: boolean;
};

// Alias `GestureResponderEvent` as `FastPressEvent` for internal handler typing.
type FastPressEvent = GestureResponderEvent;

// Consolidated per-button controller shape stored in a single `useRef` (7 Fiber hooks total instead of 43).
type FastPressableController = {
  touchActive: boolean;
  rawTouchActive: boolean;
  activeTouchId: string | number | null;
  sawTouchStart: boolean;
  sawPressIn: boolean;
  sawPressOut: boolean;
  resetTimer: ReturnType<typeof setTimeout> | null;
  lifecycleUnsubscribe: (() => void) | null;
  onPress: null | FastPressCallback | undefined;
  onPressIn: null | FastPressCallback | undefined;
  onPressOut: null | FastPressCallback | undefined;
  onResponderGrant: null | FastPressCallback | undefined;
  onStartShouldSetResponder: null | ((event: FastPressEvent) => boolean) | undefined;
  onTouchStart: null | FastPressCallback | undefined;
  onTouchEnd: PressableProps['onTouchEnd'];
  onTouchCancel: PressableProps['onTouchCancel'];
  activateOnPressIn: boolean;
  activateOnTouchStart: boolean;
  latencyLabel: string;
  latencyBudgetMs: number | undefined;
  journalActionLabel: string | undefined;
  journalActionSource: TerminalJournalSource;
  journalActionLevel: TerminalJournalLevel;
  clearPressGuardTimer: () => void;
  unregisterLifecycleHandler: () => void;
  beginPressGesture: () => void;
  runPressAction: (action: null | FastPressCallback | undefined, event: FastPressEvent) => void;
  handleResponderGrant: (event: FastPressEvent) => void;
  handleTouchEnd: (event: FastPressEvent) => void;
  handleTouchCancel: (event: FastPressEvent) => void;
  handlePressIn: (event: FastPressEvent) => void;
  handlePress: (event: FastPressEvent) => void;
  handlePressOut: (event: FastPressEvent) => void;
};

// Default 6px invisible touch target expansion on all four sides when the caller does not specify `hitSlop`.
const DEFAULT_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 } as const;

// Default 20px finger-drift tolerance outside the button bounds before a held press is cancelled.
const DEFAULT_PRESS_RETENTION_OFFSET = { top: 20, bottom: 20, left: 20, right: 20 } as const;

// Default subtle native Material ripple for Android button controls when not explicitly configured or disabled.
const DEFAULT_ANDROID_RIPPLE = { color: 'rgba(148, 163, 184, 0.16)', foreground: true } as const;

// Extract the originating touch identifier from a React Native touch event so
// multi-touch gestures (e.g. iPad two-handed grip) track this control's own
// finger rather than global `touches.length`.
const getTouchIdentifier = (event: FastPressEvent): string | number | null => {
  const nativeEvent = event?.nativeEvent as
    | {
      identifier?: string | number | null;
      changedTouches?: Array<{ identifier?: string | number | null }>;
    }
    | undefined;

  const changedId = nativeEvent?.changedTouches?.[0]?.identifier;
  if (changedId !== undefined && changedId !== null) {
    return changedId;
  }

  const directId = nativeEvent?.identifier;
  if (directId !== undefined && directId !== null) {
    return directId;
  }

  return null;
};

// Determine whether the originating tracked touch is still down on the surface.
const isTrackedTouchStillActive = (
  event: FastPressEvent,
  trackedId: string | number | null,
): boolean => {
  const nativeEvent = event?.nativeEvent as
    | {
      touches?: Array<{ identifier?: string | number | null }>;
      changedTouches?: Array<{ identifier?: string | number | null }>;
      identifier?: string | number | null;
    }
    | undefined;

  const touches = nativeEvent?.touches;
  if (!touches || touches.length === 0) {
    return false;
  }

  if (trackedId === null) {
    return touches.length > 0;
  }

  const changedTouches = nativeEvent?.changedTouches;
  if (
    changedTouches?.some((touch) => touch?.identifier === trackedId) ||
    nativeEvent?.identifier === trackedId
  ) {
    return false;
  }

  return touches.some((touch) => touch?.identifier === trackedId);
};

// Ensure synthetic or native responder events always expose safe no-op `stopPropagation` and `preventDefault` methods.
const normalizePressEvent = (event: FastPressEvent) => {
  const eventWithResponderControls = event as FastPressEvent & {
    preventDefault?: () => void;
    stopPropagation?: () => void;
  };

  // Provide a fallback no-op `stopPropagation` if missing on the event object.
  eventWithResponderControls.stopPropagation ??= () => undefined;

  // Provide a fallback no-op `preventDefault` if missing on the event object.
  eventWithResponderControls.preventDefault ??= () => undefined;

  return eventWithResponderControls;
};

// Single module-level lifecycle dispatcher shared by all active FastPressable gestures.
// Eliminates per-tap global register/unregister churn in interactionLifecycle while
// retaining zero references to idle buttons.
const activeFastPressableResetters = new Set<() => void>();
let sharedFastPressableLifecycleRegistered = false;

function handleSharedFastPressableLifecycleInterruption(): void {
  if (activeFastPressableResetters.size === 0) {
    return;
  }
  const snapshot = Array.from(activeFastPressableResetters);
  activeFastPressableResetters.clear();
  for (let i = 0; i < snapshot.length; i += 1) {
    snapshot[i]();
  }
}

function trackActiveFastPressableResetter(resetter: () => void): void {
  if (!sharedFastPressableLifecycleRegistered) {
    sharedFastPressableLifecycleRegistered = true;
    registerInteractionLifecycleHandler(handleSharedFastPressableLifecycleInterruption);
  }
  activeFastPressableResetters.add(resetter);
}

function untrackActiveFastPressableResetter(resetter: () => void): void {
  activeFastPressableResetters.delete(resetter);
}

const FAST_PRESSABLE_DEV_TIMING = typeof __DEV__ !== 'undefined' && __DEV__;

/**
 * Production-grade fast-touch button for React Native.
 *
 * Architecture:
 * - Always renders a Pressable (never a raw View) for reliable touch
 *   negotiation across all gesture contexts (ScrollView, GestureHandler).
 * - `unstable_pressDelay={0}` eliminates the ~130ms default press delay.
 * - `activateOnPressIn` fires the action on the first touch frame via
 *   onPressIn, then deduplicates the subsequent onPress with a ref guard.
 * - Raw touch-end/cancel events finish disabled or cancelled gestures. A new
 *   touch resets the guard immediately; the cleanup timer only suppresses
 *   trailing callbacks from the previous release.
 * - Avoids useState for pressed visual state to eliminate re-render churn
 *   on every tap — the visual press feedback comes from Pressable's native
 *   `({ pressed })` style function which runs on the UI thread.
 */
export const FastPressable = memo(function FastPressable({
  // Destructure press and responder callbacks.
  onPress,
  onPressIn,
  onPressOut,
  onResponderGrant,
  onStartShouldSetResponder,
  onTouchStart,
  onTouchEnd,
  onTouchCancel,

  // Destructure disabled flag, child elements, and visual styling.
  disabled,
  children,
  style,

  // Destructure touch geometry and press-delay overrides.
  hitSlop,
  pressRetentionOffset,
  unstable_pressDelay,

  // Destructure latency telemetry and terminal journal props.
  latencyLabel: explicitLatencyLabel,
  latencyBudgetMs,
  journalActionLabel,
  journalActionSource = 'Actions',
  journalActionLevel = 'info',

  // Destructure early-activation mode flags.
  activateOnPressIn = false,
  activateOnTouchStart = false,

  // Collect all remaining standard `PressableProps` (such as `testID`, `accessibilityLabel`, `accessibilityRole`).
  ...props
}: FastPressableProps) {
  // Guard ref: prevents the same tap from firing onPress twice when
  // activateOnPressIn already ran it during onPressIn.
  const handledOnPressInRef = React.useRef(false);

  // Tracks whether a caller-supplied `onPressIn` callback was already invoked during this gesture.
  const deliveredExplicitPressInRef = React.useRef(false);

  // Ref mirroring `disabled` so raw `onTouchStart` honors disabled synchronously.
  const disabledRef = React.useRef(disabled);

  // Unlabelled presses used to all report as `fastPress`, which made a slow
  // control impossible to find. Fall back to the control's own identity.
  const latencyLabel = explicitLatencyLabel
    ?? (typeof props.testID === 'string' && props.testID ? `fastPress:${props.testID}` : undefined)
    ?? (typeof props.accessibilityLabel === 'string' && props.accessibilityLabel
      ? `fastPress:${props.accessibilityLabel}`
      : 'fastPress');

  // Consolidate all mutable gesture state, latest prop mirrors, and stable event
  // handlers into ONE ref-backed controller (drops 43 React Fiber hooks -> 7 hooks
  // per button across Quotes/Trade/History/Chart lists while keeping every native
  // Pressable handler reference 100% stable across parent renders).
  const controllerRef = React.useRef<FastPressableController | null>(null);

  if (controllerRef.current === null) {
    const c: FastPressableController = {
      touchActive: false,
      rawTouchActive: false,
      activeTouchId: null,
      sawTouchStart: false,
      sawPressIn: false,
      sawPressOut: false,
      resetTimer: null,
      lifecycleUnsubscribe: null,
      onPress,
      onPressIn,
      onPressOut,
      onResponderGrant,
      onStartShouldSetResponder,
      onTouchStart,
      onTouchEnd,
      onTouchCancel,
      activateOnPressIn,
      activateOnTouchStart,
      latencyLabel,
      latencyBudgetMs,
      journalActionLabel,
      journalActionSource,
      journalActionLevel,
      clearPressGuardTimer: () => {
        if (c.resetTimer) {
          clearTimeout(c.resetTimer);
          c.resetTimer = null;
        }
      },
      unregisterLifecycleHandler: () => {
        if (c.lifecycleUnsubscribe) {
          untrackActiveFastPressableResetter(resetGestureOnLifecycleInterruption);
          c.lifecycleUnsubscribe = null;
        }
      },
      beginPressGesture: () => {
        if (!c.touchActive) {
          c.clearPressGuardTimer();
          handledOnPressInRef.current = false;
          deliveredExplicitPressInRef.current = false;
          c.activeTouchId = null;
          c.sawTouchStart = false;
          c.sawPressIn = false;
          c.sawPressOut = false;
        }
        c.touchActive = true;
        if (!c.lifecycleUnsubscribe) {
          trackActiveFastPressableResetter(resetGestureOnLifecycleInterruption);
          c.lifecycleUnsubscribe = resetGestureOnLifecycleInterruption;
        }
      },
      runPressAction: (action, event) => {
        if (!action || !interactionLifecycle.isForeground()) return;
        const startedAtMs = FAST_PRESSABLE_DEV_TIMING ? getInteractionNow() : 0;
        const latencyLabel = c.latencyLabel;
        const latencyBudgetMs = c.latencyBudgetMs;
        const journalActionLabel = c.journalActionLabel;
        if (journalActionLabel) {
          recordAppActionJournalEvent({
            message: journalActionLabel,
            source: c.journalActionSource,
            level: c.journalActionLevel,
          });
        }
        action(normalizePressEvent(event));
        scheduleActionLatencyCheck(latencyLabel, startedAtMs, latencyBudgetMs);
      },
      handleResponderGrant: (event) => {
        if (c.onResponderGrant) {
          c.runPressAction(c.onResponderGrant, event);
        }
      },
      handleTouchEnd: (event) => {
        const stillActive = isTrackedTouchStillActive(event, c.activeTouchId);
        c.touchActive = stillActive;
        c.rawTouchActive = stillActive;
        if (!stillActive) {
          c.activeTouchId = null;
        }
        if (!c.touchActive && handledOnPressInRef.current) {
          c.touchActive = !c.sawPressIn;
          resetPressGuard();
        } else if (!stillActive && !c.resetTimer) {
          c.unregisterLifecycleHandler();
        }
        c.onTouchEnd?.(event);
      },
      handleTouchCancel: (event) => {
        c.clearPressGuardTimer();
        c.unregisterLifecycleHandler();
        c.activeTouchId = null;
        c.rawTouchActive = false;
        c.touchActive = false;
        handledOnPressInRef.current = false;
        deliveredExplicitPressInRef.current = false;
        c.sawTouchStart = false;
        c.sawPressIn = false;
        c.sawPressOut = false;
        c.onTouchCancel?.(event);
      },
      handlePressIn: (event) => {
        const runPressAction = c.runPressAction;
        if (!c.activateOnPressIn && !c.activateOnTouchStart) {
          const onPressIn = c.onPressIn;
          if (onPressIn) {
            deliveredExplicitPressInRef.current = !c.onPress;
            runPressAction(onPressIn, event);
          }
          return;
        }
        if (!c.rawTouchActive && !c.sawPressIn && handledOnPressInRef.current) {
          c.sawPressIn = true;
          c.touchActive = false;
          const onPressIn = c.onPressIn;
          const onPress = c.onPress;
          if (onPressIn && onPressIn !== onPress) {
            deliveredExplicitPressInRef.current = true;
            runPressAction(onPressIn, event);
          }
          resetPressGuard();
          return;
        }
        if (!c.rawTouchActive && c.sawPressIn) {
          c.touchActive = false;
        }
        c.beginPressGesture();
        c.sawPressIn = true;
        const onPressIn = c.onPressIn;
        const onPress = c.onPress;
        const activateOnPressIn = c.activateOnPressIn;
        const pressAlreadyHandled = handledOnPressInRef.current;

        if (onPressIn && (!pressAlreadyHandled || onPressIn !== onPress)) {
          deliveredExplicitPressInRef.current = true;
          runPressAction(onPressIn, event);
        }

        if (activateOnPressIn && onPress && !pressAlreadyHandled) {
          c.clearPressGuardTimer();
          handledOnPressInRef.current = true;
          if (onPress !== onPressIn) {
            runPressAction(onPress, event);
          }
        }
      },
      handlePress: (event) => {
        const runPressAction = c.runPressAction;
        if (!c.activateOnPressIn && !c.activateOnTouchStart && !handledOnPressInRef.current) {
          const onPress = c.onPress;
          const onPressIn = c.onPressIn;
          if (onPress) {
            runPressAction(onPress, event);
          } else if (onPressIn && !deliveredExplicitPressInRef.current) {
            runPressAction(onPressIn, event);
          }
          deliveredExplicitPressInRef.current = false;
          return;
        }

        c.touchActive = false;
        c.rawTouchActive = false;
        c.activeTouchId = null;
        c.sawTouchStart = false;
        c.sawPressIn = false;
        c.sawPressOut = false;

        if (handledOnPressInRef.current) {
          handledOnPressInRef.current = false;
          deliveredExplicitPressInRef.current = false;
          c.clearPressGuardTimer();
          c.unregisterLifecycleHandler();
          return;
        }

        c.clearPressGuardTimer();
        c.unregisterLifecycleHandler();
        const onPress = c.onPress;
        const onPressIn = c.onPressIn;

        if (onPress) {
          runPressAction(onPress, event);
          deliveredExplicitPressInRef.current = false;
          return;
        }

        if (onPressIn && !deliveredExplicitPressInRef.current) {
          runPressAction(onPressIn, event);
        }

        deliveredExplicitPressInRef.current = false;
      },
      handlePressOut: (event) => {
        if (!c.activateOnPressIn && !c.activateOnTouchStart && !handledOnPressInRef.current) {
          if (c.onPressOut) {
            c.onPressOut(event);
          }
          return;
        }

        c.sawPressOut = true;
        if (c.onPressOut) {
          c.onPressOut(event);
        }

        if ((c.activateOnPressIn || c.activateOnTouchStart) && handledOnPressInRef.current) {
          // Keep the guard briefly for successful taps where onPressOut precedes
          // onPress, then clear it for cancelled gestures that never emit onPress.
          resetPressGuard();
          return;
        }

        if (c.onPressIn && !c.onPress) {
          resetPressGuard();
          return;
        }

        if (!c.rawTouchActive && !c.resetTimer) {
          c.unregisterLifecycleHandler();
        }
      },
    };

    function resetGestureOnLifecycleInterruption() {
      c.clearPressGuardTimer();
      c.unregisterLifecycleHandler();
      handledOnPressInRef.current = false;
      c.touchActive = false;
      c.rawTouchActive = false;
      c.activeTouchId = null;
      c.sawTouchStart = false;
      c.sawPressIn = false;
      c.sawPressOut = false;
      deliveredExplicitPressInRef.current = false;
    }

    function resetPressGuard() {
      c.clearPressGuardTimer();
      c.resetTimer = setTimeout(() => {
        c.resetTimer = null;
        if (c.rawTouchActive) return;
        handledOnPressInRef.current = false;
        deliveredExplicitPressInRef.current = false;
        c.touchActive = false;
        c.activeTouchId = null;
        c.sawTouchStart = false;
        c.sawPressIn = false;
        c.sawPressOut = false;
        c.unregisterLifecycleHandler();
      }, FAST_PRESS_GUARD_RESET_MS);
    }

    controllerRef.current = c;
  }

  // Synchronize mutable prop mirrors on every render.
  const ctrl = controllerRef.current;
  disabledRef.current = disabled;
  ctrl.onPress = onPress;
  ctrl.onPressIn = onPressIn;
  ctrl.onPressOut = onPressOut;
  ctrl.onResponderGrant = onResponderGrant;
  ctrl.onStartShouldSetResponder = onStartShouldSetResponder;
  ctrl.onTouchStart = onTouchStart;
  ctrl.onTouchEnd = onTouchEnd;
  ctrl.onTouchCancel = onTouchCancel;
  ctrl.activateOnPressIn = activateOnPressIn;
  ctrl.activateOnTouchStart = activateOnTouchStart;
  ctrl.latencyLabel = latencyLabel;
  ctrl.latencyBudgetMs = latencyBudgetMs;
  ctrl.journalActionLabel = journalActionLabel;
  ctrl.journalActionSource = journalActionSource;
  ctrl.journalActionLevel = journalActionLevel;

  // Ensure any active guard timer and lifecycle subscription are cleared on unmount.
  React.useEffect(() => () => {
    const activeCtrl = controllerRef.current;
    if (activeCtrl) {
      activeCtrl.clearPressGuardTimer();
      activeCtrl.unregisterLifecycleHandler();
    }
  }, []);

  // Stable wrapper for `onStartShouldSetResponder` reading the latest callback mirror.
  const handleStartShouldSetResponder = useCallback((event: FastPressEvent) => {
    const onStartShouldSetResponder = controllerRef.current?.onStartShouldSetResponder;
    return Boolean(onStartShouldSetResponder?.(event));
  }, []);

  // Raw touch-start handler supporting immediate `activateOnTouchStart` execution for non-scrollable controls.
  const handleTouchStart = useCallback((event: FastPressEvent) => {
    const c = controllerRef.current;
    if (!c) return;

    if (!c.activateOnTouchStart && !c.activateOnPressIn) {
      const onTouchStart = c.onTouchStart;
      if (onTouchStart && (!disabledRef.current || onTouchStart !== c.onPress)) {
        c.runPressAction(onTouchStart, event);
      }
      return;
    }

    const incomingTouchId = getTouchIdentifier(event);
    const isDistinctTouchIdentifier =
      incomingTouchId !== null &&
      c.activeTouchId !== null &&
      incomingTouchId !== c.activeTouchId;

    if (
      isDistinctTouchIdentifier ||
      (c.sawTouchStart &&
        (!c.rawTouchActive || c.sawPressIn || c.sawPressOut))
    ) {
      c.touchActive = false;
      c.rawTouchActive = false;
      handledOnPressInRef.current = false;
      c.activeTouchId = null;
    }

    c.beginPressGesture();
    if (incomingTouchId !== null) {
      c.activeTouchId = incomingTouchId;
    }

    c.sawTouchStart = true;
    c.rawTouchActive = true;
    const onTouchStart = c.onTouchStart;
    const onPress = c.onPress;
    const activateOnTouchStart = c.activateOnTouchStart;
    const pressAlreadyHandled = handledOnPressInRef.current;

    // Pressable withholds its press callbacks while disabled, but onTouchStart
    // reaches the host View untouched, so touch-start activation must honour
    // `disabled` itself (a disabled LOGIN otherwise still submits).
    if (disabledRef.current) {
      if (onTouchStart && onTouchStart !== onPress) {
        c.runPressAction(onTouchStart, event);
      }

      return;
    }

    if (onTouchStart) {
      c.runPressAction(onTouchStart, event);
    }

    if (activateOnTouchStart && onPress && !pressAlreadyHandled) {
      c.clearPressGuardTimer();
      handledOnPressInRef.current = true;
      if (onPress !== onTouchStart) {
        c.runPressAction(onPress, event);
      }
    }
  }, []);

  const {
    handleResponderGrant,
    handleTouchEnd,
    handleTouchCancel,
    handlePressIn,
    handlePress,
    handlePressOut,
  } = ctrl;

  // Only attach the underlying Pressable handlers that are needed for the active prop combination.
  // Standard taps without `activateOnPressIn`/`activateOnTouchStart` delegate directly to native `<Pressable>`
  // without lifecycle subscriptions, raw touch listeners, or 120ms reset timers.
  const isEarlyActivation = activateOnPressIn || activateOnTouchStart;
  const needsPressInHandler = activateOnPressIn || Boolean(onPressIn);
  const needsPressHandler = Boolean(onPress) || Boolean(onPressIn);
  const needsTouchStartHandler = isEarlyActivation || Boolean(onTouchStart);
  const needsTouchEndHandler = isEarlyActivation || Boolean(onTouchEnd);
  const needsTouchCancelHandler = isEarlyActivation || Boolean(onTouchCancel);
  const needsPressOutHandler = Boolean(onPressOut) || isEarlyActivation;

  const hasExplicitAndroidRipple = Object.prototype.hasOwnProperty.call(props, 'android_ripple');
  const resolvedAndroidRipple = hasExplicitAndroidRipple
    ? props.android_ripple
    : (props.accessibilityRole === 'button' && !disabled && Boolean(onPress)
      ? DEFAULT_ANDROID_RIPPLE
      : undefined);

  // Prevent Android's non-touch focus highlight rectangle (`defaultFocusHighlightDrawable`) from
  // sticking onto buttons after cold start or hardware Back key events unless explicitly opted in.
  const hasExplicitFocusable = Object.prototype.hasOwnProperty.call(props, 'focusable');
  const resolvedFocusable = hasExplicitFocusable
    ? props.focusable
    : (Platform?.OS === 'android' ? false : undefined);

  // Render the native `Pressable` configured for zero press delay, generous hit-slop, native Android click sound/ripple, and stable ref-backed callbacks.
  return (
    <Pressable
      {...props}
      focusable={resolvedFocusable}
      disabled={disabled}
      android_disableSound={props.android_disableSound ?? false}
      android_ripple={resolvedAndroidRipple}
      style={style}
      onStartShouldSetResponder={onStartShouldSetResponder ? handleStartShouldSetResponder : undefined}
      onResponderGrant={onResponderGrant ? handleResponderGrant : undefined}
      onTouchStart={needsTouchStartHandler ? handleTouchStart : undefined}
      onTouchEnd={needsTouchEndHandler ? handleTouchEnd : undefined}
      onTouchCancel={needsTouchCancelHandler ? handleTouchCancel : undefined}
      onPressIn={needsPressInHandler ? handlePressIn : undefined}
      onPress={needsPressHandler ? handlePress : undefined}
      onPressOut={needsPressOutHandler ? handlePressOut : undefined}
      hitSlop={hitSlop ?? DEFAULT_HIT_SLOP}
      pressRetentionOffset={pressRetentionOffset ?? DEFAULT_PRESS_RETENTION_OFFSET}
      unstable_pressDelay={unstable_pressDelay ?? 0}
    >
      {children}
    </Pressable>
  );
});
