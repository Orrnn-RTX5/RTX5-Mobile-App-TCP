import { useCallback, useEffect, useRef } from 'react';
import { Platform, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { registerInteractionLifecycleHandler } from './interactionLifecycle';

/**
 * Coordinates scroll-active pausing on iOS so live WebSocket ticks, store burst
 * fan-outs, and background query notifications do not trigger synchronous Fabric
 * ShadowTree / CoreText layout commits while a UIScrollView is dragging or
 * decelerating through momentum frames.
 *
 * Strictly a no-op on Android and Web so Android scrolling and tap/live-quote
 * contracts remain completely untouched.
 */

type ScrollPauseListener = (paused: boolean) => void;

const DEFAULT_SETTLE_MS = 32;
const SAFETY_WATCHDOG_MS = 1200;
const DRAG_TO_MOMENTUM_GRACE_MS = 32;

let activeScrollCount = 0;
let pausedState = false;
let notifiedPausedState = false;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
let releaseRafId: number | null = null;
let lifecycleRegistered = false;
const listeners = new Set<ScrollPauseListener>();

const isIosRuntime = () => Platform.OS === 'ios';

function clearReleaseFrame() {
  if (releaseRafId !== null) {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(releaseRafId);
    }
    releaseRafId = null;
  }
}

function clearTimers() {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
  if (watchdogTimer !== null) {
    clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }
  clearReleaseFrame();
}

function notifyListeners(nextPaused: boolean) {
  notifiedPausedState = nextPaused;
  for (const listener of Array.from(listeners)) {
    try {
      listener(nextPaused);
    } catch {
      // Never let a subscriber error stall scroll pause release.
    }
  }
}

function ensureLifecycleRegistration() {
  if (lifecycleRegistered) {
    return;
  }
  lifecycleRegistered = true;
  try {
    registerInteractionLifecycleHandler((phase) => {
      if (phase === 'suspend') {
        forceClearIosScrollPause();
      }
    });
  } catch {
    // Ignore in isolated test environments.
  }
}

function setPausedState(nextPaused: boolean) {
  if (nextPaused) {
    clearReleaseFrame();
    if (pausedState && notifiedPausedState) {
      return;
    }
    pausedState = true;
    if (!notifiedPausedState) {
      notifyListeners(true);
    }
    return;
  }

  if (!pausedState && !notifiedPausedState && releaseRafId === null) {
    return;
  }
  pausedState = false;
  if (!notifiedPausedState) {
    clearReleaseFrame();
    return;
  }
  if (typeof requestAnimationFrame === 'function') {
    if (releaseRafId !== null) {
      return;
    }
    releaseRafId = requestAnimationFrame(() => {
      releaseRafId = null;
      if (!pausedState && notifiedPausedState) {
        notifyListeners(false);
      }
    });
    return;
  }
  notifyListeners(false);
}

function armWatchdog() {
  if (watchdogTimer !== null) {
    clearTimeout(watchdogTimer);
  }
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null;
    activeScrollCount = 0;
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    setPausedState(false);
  }, SAFETY_WATCHDOG_MS);
}

/** True while an iOS scrollable container is actively dragging or decelerating. */
export function isIosScrollPaused(): boolean {
  return isIosRuntime() && pausedState;
}

/**
 * Mark an iOS scroll interaction as active. Ref-counted so nested/concurrent
 * lists release safely without prematurely flushing another active scroll.
 */
export function beginIosScrollPause(): void {
  if (!isIosRuntime()) {
    return;
  }
  ensureLifecycleRegistration();
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
  activeScrollCount += 1;
  armWatchdog();
  setPausedState(true);
}

/**
 * Release one iOS scroll interaction token. Once all tokens are released,
 * flushes buffered subscribers after a brief post-momentum settle window.
 */
export function endIosScrollPause(settleMs = DEFAULT_SETTLE_MS): void {
  if (!isIosRuntime()) {
    return;
  }
  if (activeScrollCount > 0) {
    activeScrollCount -= 1;
  }
  if (activeScrollCount > 0) {
    return;
  }
  if (watchdogTimer !== null) {
    clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
  }
  const delay = Math.max(0, settleMs);
  if (delay === 0) {
    settleTimer = null;
    setPausedState(false);
    return;
  }
  settleTimer = setTimeout(() => {
    settleTimer = null;
    if (activeScrollCount === 0) {
      setPausedState(false);
    }
  }, delay);
}

/** Immediately clears any active iOS scroll pause (e.g. on blur/reset/tests). */
export function forceClearIosScrollPause(): void {
  activeScrollCount = 0;
  clearTimers();
  const shouldNotify = pausedState || notifiedPausedState;
  pausedState = false;
  if (shouldNotify) {
    notifyListeners(false);
  }
}

/** Subscribe to iOS scroll pause state transitions (`true` = paused, `false` = settled). */
export function subscribeIosScrollPause(listener: ScrollPauseListener): () => void {
  ensureLifecycleRegistration();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

type ScrollEventHandler = (event: NativeSyntheticEvent<NativeScrollEvent>) => void;

export type IosScrollPauseHookOptions = {
  onScrollBeginDrag?: ScrollEventHandler;
  onScrollEndDrag?: ScrollEventHandler;
  onMomentumScrollBegin?: ScrollEventHandler;
  onMomentumScrollEnd?: ScrollEventHandler;
  settleMs?: number;
};

/**
 * Returns memoized `onScrollBeginDrag`, `onScrollEndDrag`, `onMomentumScrollBegin`,
 * and `onMomentumScrollEnd` callbacks that safely hold a single ref-counted
 * `iosScrollPauseState` token for the lifetime of a drag + momentum deceleration
 * on iOS, while forwarding to any existing caller callbacks.
 */
export function useIosScrollPauseHandlers(options?: IosScrollPauseHookOptions) {
  const tokenHeldRef = useRef(false);
  const momentumActiveRef = useRef(false);
  const dragGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearGraceTimer = useCallback(() => {
    if (dragGraceTimerRef.current !== null) {
      clearTimeout(dragGraceTimerRef.current);
      dragGraceTimerRef.current = null;
    }
  }, []);

  const acquireToken = useCallback(() => {
    if (!isIosRuntime()) {
      return;
    }
    clearGraceTimer();
    if (!tokenHeldRef.current) {
      tokenHeldRef.current = true;
      beginIosScrollPause();
    } else {
      // Refresh watchdog during long continuous drags.
      armWatchdog();
    }
  }, [clearGraceTimer]);

  const releaseToken = useCallback(() => {
    clearGraceTimer();
    momentumActiveRef.current = false;
    if (tokenHeldRef.current) {
      tokenHeldRef.current = false;
      endIosScrollPause(optionsRef.current?.settleMs);
    }
  }, [clearGraceTimer]);

  useEffect(() => {
    return () => {
      releaseToken();
    };
  }, [releaseToken]);

  useEffect(() => {
    if (!isIosRuntime()) {
      return;
    }
    const unsubPause = subscribeIosScrollPause((paused) => {
      if (!paused && activeScrollCount === 0) {
        clearGraceTimer();
        tokenHeldRef.current = false;
        momentumActiveRef.current = false;
      }
    });
    const unsubLifecycle = registerInteractionLifecycleHandler((phase) => {
      if (phase === 'suspend') {
        clearGraceTimer();
        tokenHeldRef.current = false;
        momentumActiveRef.current = false;
      }
    });
    return () => {
      unsubPause();
      unsubLifecycle();
    };
  }, [clearGraceTimer]);

  const onScrollBeginDrag = useCallback<ScrollEventHandler>((event) => {
    momentumActiveRef.current = false;
    acquireToken();
    optionsRef.current?.onScrollBeginDrag?.(event);
  }, [acquireToken]);

  const onMomentumScrollBegin = useCallback<ScrollEventHandler>((event) => {
    momentumActiveRef.current = true;
    acquireToken();
    optionsRef.current?.onMomentumScrollBegin?.(event);
  }, [acquireToken]);

  const onScrollEndDrag = useCallback<ScrollEventHandler>((event) => {
    optionsRef.current?.onScrollEndDrag?.(event);
    if (!isIosRuntime()) {
      return;
    }
    const vx = Math.abs(event?.nativeEvent?.velocity?.x ?? 0);
    const vy = Math.abs(event?.nativeEvent?.velocity?.y ?? 0);
    const hasVelocity = vx > 0.05 || vy > 0.05;

    clearGraceTimer();
    dragGraceTimerRef.current = setTimeout(() => {
      dragGraceTimerRef.current = null;
      if (!momentumActiveRef.current) {
        releaseToken();
      }
    }, hasVelocity ? DRAG_TO_MOMENTUM_GRACE_MS * 2 : DRAG_TO_MOMENTUM_GRACE_MS);
  }, [clearGraceTimer, releaseToken]);

  const onMomentumScrollEnd = useCallback<ScrollEventHandler>((event) => {
    releaseToken();
    optionsRef.current?.onMomentumScrollEnd?.(event);
  }, [releaseToken]);

  return {
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollBegin,
    onMomentumScrollEnd,
  };
}
