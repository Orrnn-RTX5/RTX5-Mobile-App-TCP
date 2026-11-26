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

// Import React Native's `Pressable` component and touch responder event/prop types.
import {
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

// Default 6px invisible touch target expansion on all four sides when the caller does not specify `hitSlop`.
const DEFAULT_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 } as const;

// Default 20px finger-drift tolerance outside the button bounds before a held press is cancelled.
const DEFAULT_PRESS_RETENTION_OFFSET = { top: 20, bottom: 20, left: 20, right: 20 } as const;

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

  // Tracks whether a logical press gesture is currently open on this button.
  const touchActiveRef = React.useRef(false);

  // Tracks whether one or more physical fingers are still touching the target according to raw touch events.
  const rawTouchActiveRef = React.useRef(false);

  // Tracks the originating touch identifier for the active gesture so a second
  // finger resting elsewhere (e.g. iPad two-handed grip) cannot lock this button.
  const activeTouchIdRef = React.useRef<string | number | null>(null);

  // Tracks whether `onTouchStart` has fired during the current gesture cycle.
  const sawTouchStartRef = React.useRef(false);

  // Tracks whether `onPressIn` has fired during the current gesture cycle.
  const sawPressInRef = React.useRef(false);

  // Tracks whether `onPressOut` has fired during the current gesture cycle.
  const sawPressOutRef = React.useRef(false);

  // Tracks whether a caller-supplied `onPressIn` callback was already invoked during this gesture.
  const deliveredExplicitPressInRef = React.useRef(false);

  // Holds the timeout ID for the post-release deduplication guard cleanup timer.
  const resetTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Lazy interaction-lifecycle subscription handle (only registered while a touch
  // gesture or post-release guard is active, avoiding O(N) mount/unmount Set churn
  // across idle FlatList rows during scrolling).
  const lifecycleUnsubscribeRef = React.useRef<(() => void) | null>(null);

  // Callbacks change on every parent render whenever the parent passes an
  // inline arrow function (e.g. `onPressIn={() => doX(sym)}`). If the
  // underlying Pressable's `onPressIn` prop is re-bound on the same frame as a
  // touchdown, the touch event can land between the unbind and the rebind and
  // get dropped — that's the "tap sometimes does nothing" failure mode. We
  // hold every callback in a ref so the handlers passed to Pressable can stay
  // stable across renders.
  const onPressRef = React.useRef(onPress);
  const onPressInRef = React.useRef(onPressIn);
  const onPressOutRef = React.useRef(onPressOut);
  const onResponderGrantRef = React.useRef(onResponderGrant);
  const onStartShouldSetResponderRef = React.useRef(onStartShouldSetResponder);
  const onTouchStartRef = React.useRef(onTouchStart);
  const onTouchEndRef = React.useRef(onTouchEnd);
  const onTouchCancelRef = React.useRef(onTouchCancel);
  const activateOnPressInRef = React.useRef(activateOnPressIn);
  const activateOnTouchStartRef = React.useRef(activateOnTouchStart);
  const disabledRef = React.useRef(disabled);

  // Unlabelled presses used to all report as `fastPress`, which made a slow
  // control impossible to find. Fall back to the control's own identity.
  const latencyLabel = explicitLatencyLabel
    ?? (typeof props.testID === 'string' && props.testID ? `fastPress:${props.testID}` : undefined)
    ?? (typeof props.accessibilityLabel === 'string' && props.accessibilityLabel
      ? `fastPress:${props.accessibilityLabel}`
      : 'fastPress');

  // Refs holding the latest telemetry and journal metadata so `runPressAction` remains a zero-dependency stable callback.
  const latencyLabelRef = React.useRef(latencyLabel);
  const latencyBudgetMsRef = React.useRef(latencyBudgetMs);
  const journalActionLabelRef = React.useRef(journalActionLabel);
  const journalActionSourceRef = React.useRef(journalActionSource);
  const journalActionLevelRef = React.useRef(journalActionLevel);

  // Synchronize all mutable refs with the latest props on every render.
  onPressRef.current = onPress;
  onPressInRef.current = onPressIn;
  onPressOutRef.current = onPressOut;
  onResponderGrantRef.current = onResponderGrant;
  onStartShouldSetResponderRef.current = onStartShouldSetResponder;
  onTouchStartRef.current = onTouchStart;
  onTouchEndRef.current = onTouchEnd;
  onTouchCancelRef.current = onTouchCancel;
  activateOnPressInRef.current = activateOnPressIn;
  activateOnTouchStartRef.current = activateOnTouchStart;
  disabledRef.current = disabled;
  latencyLabelRef.current = latencyLabel;
  latencyBudgetMsRef.current = latencyBudgetMs;
  journalActionLabelRef.current = journalActionLabel;
  journalActionSourceRef.current = journalActionSource;
  journalActionLevelRef.current = journalActionLevel;

  // Cancel any pending post-release guard reset timeout.
  const clearPressGuardTimer = useCallback(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  // Unsubscribe from global foreground/resume resets once this pressable is idle.
  const unregisterLifecycleHandler = useCallback(() => {
    if (lifecycleUnsubscribeRef.current) {
      lifecycleUnsubscribeRef.current();
      lifecycleUnsubscribeRef.current = null;
    }
  }, []);

  // Reset all touch and deduplication flags if the OS backgrounds/resumes the app mid-gesture.
  const resetGestureOnLifecycleInterruption = useCallback(() => {
    // App switching can terminate a touch without onPressOut/onPress. Its
    // deduplication guard must not swallow the first new gesture after resume.
    clearPressGuardTimer();
    unregisterLifecycleHandler();
    handledOnPressInRef.current = false;
    touchActiveRef.current = false;
    rawTouchActiveRef.current = false;
    activeTouchIdRef.current = null;
    sawTouchStartRef.current = false;
    sawPressInRef.current = false;
    sawPressOutRef.current = false;
    deliveredExplicitPressInRef.current = false;
  }, [clearPressGuardTimer, unregisterLifecycleHandler]);

  // Lazily register for foreground/resume resets only when a touch gesture begins.
  const ensureLifecycleRegistered = useCallback(() => {
    if (!lifecycleUnsubscribeRef.current) {
      lifecycleUnsubscribeRef.current = registerInteractionLifecycleHandler(
        resetGestureOnLifecycleInterruption,
      );
    }
  }, [resetGestureOnLifecycleInterruption]);

  // Ensure any active guard timer and lifecycle subscription are cleared on unmount.
  React.useEffect(() => () => {
    clearPressGuardTimer();
    unregisterLifecycleHandler();
  }, [clearPressGuardTimer, unregisterLifecycleHandler]);

  // Execute a press/touch callback while recording journal audit events and scheduling a frame-latency measurement.
  const runPressAction = useCallback((action: null | FastPressCallback | undefined, event: FastPressEvent) => {
    // Do not fire UI actions if no callback exists or the app is not in the foreground.
    if (!action || !interactionLifecycle.isForeground()) return;

    // Capture high-resolution start timestamp before invoking the callback.
    const startedAtMs = getInteractionNow();
    const latencyLabel = latencyLabelRef.current;
    const latencyBudgetMs = latencyBudgetMsRef.current;
    const journalActionLabel = journalActionLabelRef.current;

    // Optionally log the user interaction in the Terminal Journal state store.
    if (journalActionLabel) {
      recordAppActionJournalEvent({
        message: journalActionLabel,
        source: journalActionSourceRef.current,
        level: journalActionLevelRef.current,
      });
    }

    // Invoke the caller's handler with a normalized event object.
    action(normalizePressEvent(event));

    // Measure how long the resulting visual frame takes against the latency budget.
    scheduleActionLatencyCheck(latencyLabel, startedAtMs, latencyBudgetMs);
  }, []);

  // Schedule a short timer (`FAST_PRESS_GUARD_RESET_MS`) to clear gesture guards after touch release or cancellation.
  const resetPressGuard = useCallback(() => {
    clearPressGuardTimer();
    resetTimerRef.current = setTimeout(() => {
      resetTimerRef.current = null;

      // Press-out can mean leaving the hit rectangle while still touching.
      // The same finger returning must not start another action.
      if (rawTouchActiveRef.current) return;
      handledOnPressInRef.current = false;
      deliveredExplicitPressInRef.current = false;
      touchActiveRef.current = false;
      activeTouchIdRef.current = null;
      sawTouchStartRef.current = false;
      sawPressInRef.current = false;
      sawPressOutRef.current = false;
      unregisterLifecycleHandler();
    }, FAST_PRESS_GUARD_RESET_MS);
  }, [clearPressGuardTimer, unregisterLifecycleHandler]);

  // Stable wrapper for `onStartShouldSetResponder` reading the latest callback ref.
  const handleStartShouldSetResponder = useCallback((event: FastPressEvent) => {
    const onStartShouldSetResponder = onStartShouldSetResponderRef.current;
    return Boolean(onStartShouldSetResponder?.(event));
  }, []);

  // Stable wrapper for `onResponderGrant` reading the latest callback ref.
  const handleResponderGrant = useCallback((event: FastPressEvent) => {
    if (onResponderGrantRef.current) {
      runPressAction(onResponderGrantRef.current, event);
    }
  }, [runPressAction]);

  // Open a fresh press gesture cycle if one is not already active, clearing stale state from any prior tap.
  const beginPressGesture = useCallback(() => {
    // Native responder grant can fire press-in BEFORE raw touch-start.
    // Whichever arrives first opens the gesture; the other shares its guard.
    if (!touchActiveRef.current) {
      clearPressGuardTimer();
      handledOnPressInRef.current = false;
      deliveredExplicitPressInRef.current = false;
      activeTouchIdRef.current = null;
      sawTouchStartRef.current = false;
      sawPressInRef.current = false;
      sawPressOutRef.current = false;
    }

    touchActiveRef.current = true;
    ensureLifecycleRegistered();
  }, [clearPressGuardTimer, ensureLifecycleRegistered]);

  // Raw touch-start handler supporting immediate `activateOnTouchStart` execution for non-scrollable controls.
  const handleTouchStart = useCallback((event: FastPressEvent) => {
    const incomingTouchId = getTouchIdentifier(event);
    const isDistinctTouchIdentifier =
      incomingTouchId !== null &&
      activeTouchIdRef.current !== null &&
      incomingTouchId !== activeTouchIdRef.current;

    // If a new touch-start arrives with a distinct touch identifier, or after a
    // previous gesture already saw press-in/out or finished raw touch, reset
    // touch flags cleanly so `beginPressGesture` starts fresh.
    if (
      isDistinctTouchIdentifier ||
      (sawTouchStartRef.current &&
        (!rawTouchActiveRef.current || sawPressInRef.current || sawPressOutRef.current))
    ) {
      touchActiveRef.current = false;
      rawTouchActiveRef.current = false;
      handledOnPressInRef.current = false;
      activeTouchIdRef.current = null;
    }

    // Open the gesture cycle and mark raw touch-start as active.
    beginPressGesture();
    if (incomingTouchId !== null) {
      activeTouchIdRef.current = incomingTouchId;
    }

    sawTouchStartRef.current = true;
    rawTouchActiveRef.current = true;
    const onTouchStart = onTouchStartRef.current;
    const onPress = onPressRef.current;
    const activateOnTouchStart = activateOnTouchStartRef.current;
    const pressAlreadyHandled = handledOnPressInRef.current;

    // Pressable withholds its press callbacks while disabled, but onTouchStart
    // reaches the host View untouched, so touch-start activation must honour
    // `disabled` itself (a disabled LOGIN otherwise still submits).
    if (disabledRef.current) {
      if (onTouchStart && onTouchStart !== onPress) {
        runPressAction(onTouchStart, event);
      }

      return;
    }

    // Run any explicit `onTouchStart` listener supplied by the caller.
    if (onTouchStart) {
      runPressAction(onTouchStart, event);
    }

    // When `activateOnTouchStart` is enabled, fire `onPress` immediately on touch-down and latch `handledOnPressInRef`.
    if (activateOnTouchStart && onPress && !pressAlreadyHandled) {
      clearPressGuardTimer();
      handledOnPressInRef.current = true;
      if (onPress !== onTouchStart) {
        runPressAction(onPress, event);
      }
    }
  }, [beginPressGesture, clearPressGuardTimer, runPressAction]);

  // Shared helper for `onTouchEnd` that updates active touch tracking and schedules guard cleanup.
  const finishTouch = useCallback((event: FastPressEvent) => {
    // Check whether the originating touch is still down on the surface rather
    // than inspecting global multi-touch `touches.length`.
    const stillActive = isTrackedTouchStillActive(event, activeTouchIdRef.current);
    touchActiveRef.current = stillActive;
    rawTouchActiveRef.current = stillActive;
    if (!stillActive) {
      activeTouchIdRef.current = null;
    }

    // Once the tracked touch lifts after an early-activated tap, schedule the deduplication guard reset.
    if (!touchActiveRef.current && handledOnPressInRef.current) {
      touchActiveRef.current = !sawPressInRef.current;

      // Keep the release's trailing onPress suppressed. A new touch resets
      // this guard synchronously, without waiting for the cleanup timer.
      resetPressGuard();
    } else if (!stillActive && !resetTimerRef.current) {
      unregisterLifecycleHandler();
    }
  }, [resetPressGuard, unregisterLifecycleHandler]);

  // Raw touch-end handler that finalizes touch tracking and forwards to any caller `onTouchEnd`.
  const handleTouchEnd = useCallback((event: FastPressEvent) => {
    finishTouch(event);
    onTouchEndRef.current?.(event);
  }, [finishTouch]);

  // Raw touch-cancel handler that cleanly resets touch state when the OS or a parent ScrollView steals the gesture.
  const handleTouchCancel = useCallback((event: FastPressEvent) => {
    clearPressGuardTimer();
    unregisterLifecycleHandler();
    activeTouchIdRef.current = null;
    rawTouchActiveRef.current = false;
    touchActiveRef.current = false;
    handledOnPressInRef.current = false;
    deliveredExplicitPressInRef.current = false;
    sawTouchStartRef.current = false;
    sawPressInRef.current = false;
    sawPressOutRef.current = false;
    onTouchCancelRef.current?.(event);
  }, [clearPressGuardTimer, unregisterLifecycleHandler]);

  // Pressability `onPressIn` handler supporting `activateOnPressIn` early action firing and deduplication.
  const handlePressIn = useCallback((event: FastPressEvent) => {
    // Handle late `onPressIn` arriving after a very fast `activateOnTouchStart` tap already released.
    if (!rawTouchActiveRef.current && !sawPressInRef.current && handledOnPressInRef.current) {
      sawPressInRef.current = true;
      touchActiveRef.current = false;
      const onPressIn = onPressInRef.current;
      const onPress = onPressRef.current;
      if (onPressIn && onPressIn !== onPress) {
        deliveredExplicitPressInRef.current = true;
        runPressAction(onPressIn, event);
      }

      resetPressGuard();

      return;
    }

    if (!rawTouchActiveRef.current && sawPressInRef.current) {
      touchActiveRef.current = false;
    }

    // Ensure gesture state is open and record that `onPressIn` has occurred.
    beginPressGesture();
    sawPressInRef.current = true;
    const onPressIn = onPressInRef.current;
    const onPress = onPressRef.current;
    const activateOnPressIn = activateOnPressInRef.current;
    const pressAlreadyHandled = handledOnPressInRef.current;

    // Deliver explicit `onPressIn` if provided and not already run as an early `onPress`.
    if (onPressIn && (!pressAlreadyHandled || onPressIn !== onPress)) {
      deliveredExplicitPressInRef.current = true;
      runPressAction(onPressIn, event);
    }

    // When `activateOnPressIn` is enabled, fire `onPress` right now on press-in and latch `handledOnPressInRef` so the trailing `onPress` is skipped.
    if (activateOnPressIn && onPress && !pressAlreadyHandled) {
      clearPressGuardTimer();
      handledOnPressInRef.current = true;
      if (onPress !== onPressIn) {
        runPressAction(onPress, event);
      }
    }
  }, [beginPressGesture, clearPressGuardTimer, resetPressGuard, runPressAction]);

  // Pressability `onPress` handler fired on tap completion; deduplicates if `activateOnPressIn`/`activateOnTouchStart` already executed `onPress`.
  const handlePress = useCallback((event: FastPressEvent) => {
    touchActiveRef.current = false;
    rawTouchActiveRef.current = false;
    activeTouchIdRef.current = null;
    sawTouchStartRef.current = false;
    sawPressInRef.current = false;
    sawPressOutRef.current = false;

    // Skip if already fired during onPressIn
    if (handledOnPressInRef.current) {
      handledOnPressInRef.current = false;
      deliveredExplicitPressInRef.current = false;
      clearPressGuardTimer();
      unregisterLifecycleHandler();

      return;
    }

    clearPressGuardTimer();
    unregisterLifecycleHandler();
    const onPress = onPressRef.current;
    const onPressIn = onPressInRef.current;

    // Standard tap path: run `onPress` when the user releases inside the target.
    if (onPress) {
      runPressAction(onPress, event);
      deliveredExplicitPressInRef.current = false;
      return;
    }

    // Fallback for controls that only pass `onPressIn` and whose press-in was coalesced into `onPress`.
    if (onPressIn && !deliveredExplicitPressInRef.current) {
      runPressAction(onPressIn, event);
    }

    deliveredExplicitPressInRef.current = false;
  }, [clearPressGuardTimer, runPressAction, unregisterLifecycleHandler]);

  // Pressability `onPressOut` handler that forwards to caller `onPressOut` and schedules guard cleanup.
  const handlePressOut = useCallback((event: FastPressEvent) => {
    sawPressOutRef.current = true;
    if (onPressOutRef.current) {
      onPressOutRef.current(event);
    }

    if ((activateOnPressInRef.current || activateOnTouchStartRef.current) && handledOnPressInRef.current) {
      // Keep the guard briefly for successful taps where onPressOut precedes
      // onPress, then clear it for cancelled gestures that never emit onPress.
      resetPressGuard();
      return;
    }

    if (onPressInRef.current && !onPressRef.current) {
      resetPressGuard();
      return;
    }

    if (!rawTouchActiveRef.current && !resetTimerRef.current) {
      unregisterLifecycleHandler();
    }
  }, [resetPressGuard, unregisterLifecycleHandler]);

  // Only attach the underlying Pressable handlers that are needed for the active prop combination.
  const needsPressInHandler = activateOnPressIn || Boolean(onPressIn);
  const needsPressHandler = Boolean(onPress) || Boolean(onPressIn);
  const needsTouchStartHandler = activateOnTouchStart || activateOnPressIn || Boolean(onTouchStart);
  const needsPressOutHandler = Boolean(onPressOut) || activateOnPressIn || activateOnTouchStart || Boolean(onPressIn);

  // Render the native `Pressable` configured for zero press delay, generous hit-slop, and stable ref-backed callbacks.
  return (
    <Pressable
      {...props}
      disabled={disabled}
      android_disableSound={props.android_disableSound ?? true}
      style={style}
      onStartShouldSetResponder={onStartShouldSetResponder ? handleStartShouldSetResponder : undefined}
      onResponderGrant={onResponderGrant ? handleResponderGrant : undefined}
      onTouchStart={needsTouchStartHandler ? handleTouchStart : undefined}
      onTouchEnd={needsTouchStartHandler || onTouchEnd ? handleTouchEnd : undefined}
      onTouchCancel={needsTouchStartHandler || onTouchCancel ? handleTouchCancel : undefined}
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
