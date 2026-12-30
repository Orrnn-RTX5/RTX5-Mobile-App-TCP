// =============================================================================
// FILE: src/ui/components/TradeSoundHost.tsx
//
// Ultra-lightweight, zero-visual hidden WebView audio engine for Android & iOS
// trade execution sounds (Buy, Sell, Close Trade) over OTA updates.
//
// Lifecycle & RAM guarantees:
//   - Mounted inside `DeferredRootRetainedHosts` (0 ms Frame-0 startup cost).
//   - Returns `null` on Web (Web uses direct `globalThis.Audio` in `tradeSoundEngine`).
//   - Waits until the trader is logged in + 6 s continuous post-paint foreground settle
//     (or wakes instantly if a trade sound fires earlier) so guest mode uses 0 bytes.
//   - Uses `androidLayerType="none"` (0 offscreen GPU FBO memory). On Android,
//     once mounted the hidden WebView is kept alive across idle/memory/
//     background/mute transitions (audio is silenced in-page and the same
//     instance reloads on the next trade) because synchronous native destroy
//     can race RenderThread texture deletion; iOS releases on memoryWarning
//     and remounts transparently on the next trade.
//   - Keeps iOS-only WKWebView props strictly gated behind `Platform.OS === 'ios'`
//     so Android Fabric never encounters an unsupported prop cast.
// =============================================================================

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, DeviceEventEmitter, NativeModules, Platform, StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

import {
  flushPendingTradeSounds,
  hasNativeTradeSoundPlayback,
  isDeviceSilent,
  registerTradeSoundNativeHost,
  setDeviceSilent,
  setDeviceSilentResolver,
  setNativeTradeSoundPlayer,
  setTradeSoundsEnabled,
  subscribeTradeSoundWakeup,
  type TradeSoundKind,
} from '../../services/tradeSoundEngine';
import { TRADE_SOUND_WEBVIEW_HTML } from '../../services/tradeSoundWav';
import { useUserPreferences } from '../../state/userPreferences';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';

const AUDIO_HOST_IDLE_PREWARM_MS = 6_000;
const AUDIO_HOST_IDLE_UNMOUNT_MS = 60_000;
const AUDIO_HOST_CONSERVE_IDLE_UNMOUNT_MS = 5_000;

const AUDIO_WEBVIEW_SOURCE = {
  html: TRADE_SOUND_WEBVIEW_HTML,
  // Android RNCWebViewClient.onPageFinished calls CookieManager.getCookie(url);
  // Chromium AwCookieManager throws URISyntaxException on `about:blank`, so use
  // an inert local HTTPS baseUrl on Android (zero network traffic, local HTML only).
  baseUrl: Platform.OS === 'android' ? 'https://localhost/' : 'about:blank',
} as const;

// Strictly iOS-only WKWebView properties so Android Fabric never receives iOS props.
// `ignoreSilentHardwareSwitch: false` guarantees iOS respects the physical Ring/Silent switch.
const IOS_ONLY_AUDIO_WEBVIEW_PROPS: Partial<WebViewProps> | undefined =
  Platform.OS === 'ios'
    ? {
        allowsInlineMediaPlayback: true,
        ignoreSilentHardwareSwitch: false,
        allowsLinkPreview: false,
        textInteractionEnabled: false,
        dataDetectorTypes: ['none'],
        incognito: true,
        hideKeyboardAccessoryView: true,
        keyboardDisplayRequiresUserAction: true,
      }
    : undefined;

interface Rtx5DeviceAudioNativeModule {
  isDeviceSilentSync?: () => boolean;
  getAudioState?: () => Promise<{ silent?: boolean; ringerMode?: string }>;
  playTradeSound?: (kind: TradeSoundKind) => void;
}

function getOptionalDeviceAudioModule(): Rtx5DeviceAudioNativeModule | null {
  if (Platform.OS !== 'android') return null;
  try {
    const mod = (NativeModules as Record<string, unknown> | undefined)?.Rtx5DeviceAudio;
    return mod && typeof mod === 'object' ? (mod as Rtx5DeviceAudioNativeModule) : null;
  } catch {
    return null;
  }
}

function getOptionalNativeDirectTradeSoundPlayer(): ((kind: TradeSoundKind) => void) | null {
  try {
    const mod = (NativeModules as Record<string, unknown> | undefined)?.Rtx5DeviceAudio as
      | Rtx5DeviceAudioNativeModule
      | undefined;
    if (mod && typeof mod.playTradeSound === 'function') {
      return (kind: TradeSoundKind) => {
        if (AppState.currentState !== 'active') return;
        mod.playTradeSound?.(kind);
      };
    }
    return null;
  } catch {
    return null;
  }
}

const allowLocalAudioDocumentOnly: NonNullable<WebViewProps['onShouldStartLoadWithRequest']> = (req) => {
  const url = req?.url ?? '';
  return url === 'about:blank' || url === 'https://localhost/' || url.startsWith('data:');
};

export const TradeSoundHost = memo(function TradeSoundHost() {
  if (Platform.OS === 'web') {
    return null;
  }

  return <NativeTradeSoundHost />;
});

function NativeTradeSoundHost() {
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const tradeSoundsEnabled = useUserPreferences((s) => s.tradeSoundsEnabled);
  const nativeDirectPlayer = useMemo(() => getOptionalNativeDirectTradeSoundPlayer(), []);
  const nativePlaybackAvailable = nativeDirectPlayer !== null || hasNativeTradeSoundPlayback();

  // Keep the global pure-JS trade sound engine aligned with the persisted user toggle.
  useEffect(() => {
    setTradeSoundsEnabled(tradeSoundsEnabled);
  }, [tradeSoundsEnabled]);

  // Bind direct native AudioTrack / AVAudioPlayer playback when exposed by the binary.
  useEffect(() => {
    if (!nativeDirectPlayer) return undefined;
    setNativeTradeSoundPlayer(nativeDirectPlayer);
    return () => {
      setNativeTradeSoundPlayer(null);
    };
  }, [nativeDirectPlayer]);

  // Connect optional native Android ringer/silent/DND bridge when present in the binary
  // (safe no-op on older Play Store binaries that do not ship `Rtx5DeviceAudio`).
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const nativeAudio = getOptionalDeviceAudioModule();
    if (!nativeAudio) return undefined;

    if (typeof nativeAudio.isDeviceSilentSync === 'function') {
      setDeviceSilentResolver(() => Boolean(nativeAudio.isDeviceSilentSync?.()));
      try {
        setDeviceSilent(Boolean(nativeAudio.isDeviceSilentSync()));
      } catch {
        // Ignore transient native read error.
      }
    }

    const syncAsyncAudioState = () => {
      if (typeof nativeAudio.getAudioState !== 'function') return;
      nativeAudio
        .getAudioState()
        .then((res) => {
          if (res && typeof res.silent === 'boolean') {
            setDeviceSilent(res.silent);
          }
        })
        .catch(() => undefined);
    };

    syncAsyncAudioState();

    const eventSub = DeviceEventEmitter.addListener('rtx5DeviceSilentChanged', (payload: unknown) => {
      if (payload && typeof payload === 'object' && typeof (payload as { silent?: unknown }).silent === 'boolean') {
        setDeviceSilent(Boolean((payload as { silent: boolean }).silent));
      }
    });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncAsyncAudioState();
      }
    });

    return () => {
      eventSub.remove();
      appStateSub.remove();
      setDeviceSilentResolver(null);
    };
  }, []);

  // Native AudioTrack / AVAudioPlayer playback eliminates the 30-80 MB hidden
  // WebView renderer process permanently on binaries shipping `playTradeSound`.
  if (nativePlaybackAvailable) {
    return null;
  }

  return (
    <WebViewTradeSoundHost
      isLoggedIn={isLoggedIn}
      tradeSoundsEnabled={tradeSoundsEnabled}
    />
  );
}

function WebViewTradeSoundHost({
  isLoggedIn,
  tradeSoundsEnabled,
}: {
  isLoggedIn: boolean;
  tradeSoundsEnabled: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  const [generation, setGeneration] = useState(0);
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const highRamConfirmed = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );
  const webViewRef = useRef<WebView | null>(null);
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const readyRef = useRef(false);
  const pendingProcessRecoveryRef = useRef(false);
  const idleUnmountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingIdleUnmountRef = useRef(false);
  const hasPrewarmedOnceRef = useRef(false);
  // Android WebView fallback only: once the hidden Chromium WebView exists it is
  // never torn down on idle/memory/background/mute transitions. Unpatched
  // binaries run the synchronous native destroy on the UI thread, which can
  // race RenderThread texture deletion. Instead audio is silenced in-page and
  // the same instance is reloaded when a later trade sound needs it again.
  const androidAudioStaleRef = useRef(false);
  const androidInitialAudioWebViewMountedRef = useRef(false);
  const androidRemountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // iOS only: delayed foreground-resume teardown (idle unmount / process
  // recovery) so WKWebView finalization never coincides with resume layout.
  const iosResumeTeardownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Android only: delayed foreground-resume same-instance reload (1500ms) so a
  // Chromium reload never stalls the T+0 foreground burst. The WebView itself
  // is never unmounted on Android (#7905666263).
  const androidResumeReloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelIdleUnmountTimerOnly = useCallback(() => {
    if (idleUnmountTimerRef.current) {
      clearTimeout(idleUnmountTimerRef.current);
      idleUnmountTimerRef.current = null;
    }
  }, []);

  const clearIosResumeTeardownTimer = useCallback(() => {
    if (iosResumeTeardownTimerRef.current !== null) {
      clearTimeout(iosResumeTeardownTimerRef.current);
      iosResumeTeardownTimerRef.current = null;
    }
  }, []);

  const clearAndroidResumeReloadTimer = useCallback(() => {
    if (androidResumeReloadTimerRef.current !== null) {
      clearTimeout(androidResumeReloadTimerRef.current);
      androidResumeReloadTimerRef.current = null;
    }
  }, []);

  const clearIdleUnmountTimer = useCallback(() => {
    cancelIdleUnmountTimerOnly();
    pendingIdleUnmountRef.current = false;
  }, [cancelIdleUnmountTimerOnly]);

  // Stop Chromium loading work right before Fabric drops the hidden WebView
  // so no render/load callback can race the native teardown.
  const stopAudioWebViewBeforeUnmount = useCallback(() => {
    try { webViewRef.current?.stopLoading?.(); } catch {}
  }, []);

  // Android: pause any in-page audio elements and suspend AudioContext instead of
  // destroying the WebView, freeing active native audio mixer buffers while keeping
  // the Chromium instance safely mounted (#7905666263).
  const silenceAndroidAudioWebView = useCallback(() => {
    // Never inject JS into Android Chromium WebView while backgrounded/paused:
    // Chromium's main-looper evaluateJavascript IPC can block on ART GC under
    // LOW_MEMORY and trigger a Background ANR (`RTX5-MOBILE-3A`).
    if (AppState.currentState !== 'active') {
      androidAudioStaleRef.current = true;
      return;
    }
    try {
      webViewRef.current?.injectJavaScript(
        'try{if(typeof window.__rtx5SuspendAudio==="function"){window.__rtx5SuspendAudio();}else{document.querySelectorAll("audio").forEach(function(el){try{el.pause();el.currentTime=0;}catch(_e){}});}}catch(_e){}true;',
      );
    } catch {}
  }, []);

  // Android recovery without a generation bump: reload the same WebView instance
  // so Fabric never destroys and recreates a Chromium view in one commit.
  const reloadAndroidAudioWebView = useCallback(() => {
    // A direct reload (e.g. immediate trade-sound wakeup) supersedes any
    // pending deferred foreground-resume reload; never stack two reloads.
    if (androidResumeReloadTimerRef.current !== null) {
      clearTimeout(androidResumeReloadTimerRef.current);
      androidResumeReloadTimerRef.current = null;
    }
    androidAudioStaleRef.current = false;
    readyRef.current = false;
    try {
      webViewRef.current?.reload?.();
    } catch {
      androidAudioStaleRef.current = true;
    }
  }, []);

  // Android genuine renderer loss: unmount, let the render thread flush for at
  // least 100 ms, then remount with a new generation in a later commit. Never
  // instantiate a brand-new Android RNCWebView while backgrounded (AwContents
  // AutofillManager Binder sync can stall >5s -> Background ANR, RTX5-MOBILE-3S).
  const scheduleAndroidStaggeredRemount = useCallback(() => {
    if (androidRemountTimerRef.current !== null) return;
    androidAudioStaleRef.current = false;
    readyRef.current = false;
    stopAudioWebViewBeforeUnmount();
    setMounted(false);
    androidRemountTimerRef.current = setTimeout(() => {
      androidRemountTimerRef.current = null;
      if (AppState.currentState !== 'active') {
        pendingProcessRecoveryRef.current = true;
        return;
      }
      setGeneration((current) => current + 1);
      setMounted(true);
    }, 120);
  }, [stopAudioWebViewBeforeUnmount]);

  useEffect(() => () => {
    if (androidRemountTimerRef.current !== null) {
      clearTimeout(androidRemountTimerRef.current);
      androidRemountTimerRef.current = null;
    }
    if (iosResumeTeardownTimerRef.current !== null) {
      clearTimeout(iosResumeTeardownTimerRef.current);
      iosResumeTeardownTimerRef.current = null;
    }
    if (androidResumeReloadTimerRef.current !== null) {
      clearTimeout(androidResumeReloadTimerRef.current);
      androidResumeReloadTimerRef.current = null;
    }
  }, []);

  const scheduleIdleUnmount = useCallback(() => {
    clearIdleUnmountTimer();
    const idleUnmountMs = shouldConserveDeviceMemory()
      ? AUDIO_HOST_CONSERVE_IDLE_UNMOUNT_MS
      : AUDIO_HOST_IDLE_UNMOUNT_MS;
    idleUnmountTimerRef.current = setTimeout(() => {
      idleUnmountTimerRef.current = null;
      if (Platform.OS === 'android') {
        // Keep the mounted Android WebView alive past the idle window; only
        // silence in-page audio. The next trade sound reuses this instance.
        silenceAndroidAudioWebView();
        return;
      }
      if (AppState.currentState !== 'active') {
        // Defer WKWebView/Chromium teardown until foreground return so iOS never
        // runs WebKit/JavaScriptCore finalization on Thread #0 while suspended.
        pendingIdleUnmountRef.current = true;
        return;
      }
      readyRef.current = false;
      pendingProcessRecoveryRef.current = false;
      stopAudioWebViewBeforeUnmount();
      setMounted(false);
    }, idleUnmountMs);
  }, [clearIdleUnmountTimer, silenceAndroidAudioWebView, stopAudioWebViewBeforeUnmount]);

  // Clear the idle auto-unmount timer on unmount.
  useEffect(() => () => clearIdleUnmountTimer(), [clearIdleUnmountTimer]);

  // Release the hidden audio WebView immediately when trade sounds are muted.
  // Android keeps the instance mounted (silenced); the global engine has
  // already cleared its queued sounds when sounds were disabled.
  useEffect(() => {
    if (!tradeSoundsEnabled) {
      clearIdleUnmountTimer();
      if (Platform.OS === 'android') {
        silenceAndroidAudioWebView();
        readyRef.current = false;
        pendingProcessRecoveryRef.current = false;
        androidAudioStaleRef.current = true;
        return;
      }
      readyRef.current = false;
      pendingProcessRecoveryRef.current = false;
      stopAudioWebViewBeforeUnmount();
      setMounted(false);
    }
  }, [clearIdleUnmountTimer, silenceAndroidAudioWebView, stopAudioWebViewBeforeUnmount, tradeSoundsEnabled]);

  // Lazy pre-warm after 6 s of continuous foreground settle on high-RAM iOS devices without
  // native Rtx5DeviceAudio so hidden WKWebView XPC IPC never collides with launch or foreground resume.
  // On Android and memory-conserving devices (<= 4 GB RAM / low-end tier), skip eager cold-start
  // idle WebView creation (avoids spawning a 30-80 MB hidden renderer process when viewing Quotes);
  // `subscribeTradeSoundWakeup` mounts on demand on first trade and flushes within the 2.5 s queue TTL.
  useEffect(() => {
    if (!isLoggedIn) {
      hasPrewarmedOnceRef.current = false;
    }
    if (Platform.OS === 'android' || !isLoggedIn || !tradeSoundsEnabled || mounted) return undefined;
    if (conserveMemory || !highRamConfirmed || shouldConserveDeviceMemory()) return undefined;
    if (hasPrewarmedOnceRef.current) return undefined;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleWarm = () => {
      if (
        timer ||
        AppState.currentState !== 'active' ||
        shouldConserveDeviceMemory() ||
        !hasConfirmedHighRamDevice()
      ) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        if (
          AppState.currentState === 'active' &&
          !shouldConserveDeviceMemory() &&
          hasConfirmedHighRamDevice()
        ) {
          hasPrewarmedOnceRef.current = true;
          setMounted(true);
        }
      }, AUDIO_HOST_IDLE_PREWARM_MS);
    };

    scheduleWarm();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        scheduleWarm();
      } else if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    });

    return () => {
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [conserveMemory, highRamConfirmed, isLoggedIn, tradeSoundsEnabled, mounted]);

  // Wake immediately if any Buy/Sell/Close executes before idle pre-warm or after memory/idle eviction,
  // and reset the 60 s idle auto-unmount timer so the audio WebView stays warm during active bursts.
  useEffect(() => subscribeTradeSoundWakeup(() => {
    if (
      useUserPreferences.getState().tradeSoundsEnabled &&
      !isDeviceSilent() &&
      AppState.currentState === 'active'
    ) {
      const needsReloadForExplicitTrade =
        pendingIdleUnmountRef.current && mountedRef.current && !readyRef.current;
      hasPrewarmedOnceRef.current = true;
      pendingProcessRecoveryRef.current = false;
      scheduleIdleUnmount();
      if (Platform.OS === 'android' && mountedRef.current && androidAudioStaleRef.current) {
        // Same-instance reload on Android: never bump the generation key here,
        // which would destroy and recreate the Chromium WebView in one commit.
        reloadAndroidAudioWebView();
      } else if (needsReloadForExplicitTrade) {
        setGeneration((current) => current + 1);
      } else {
        setMounted(true);
      }
    }
  }), [reloadAndroidAudioWebView, scheduleIdleUnmount]);

  // Release hidden WebView on severe memory pressure while foregrounded; if memoryWarning
  // arrives while not active, disarm process recovery and defer unmount until safe foreground
  // return so iOS never runs WKWebView/JavaScriptCore finalization on Thread #0 while suspended
  // and NEVER spawns a fresh 30-80 MB WKWebView on resume unless an explicit trade sound fires.
  useEffect(() => registerMemoryPressureListener((reason) => {
    if (reason === 'memoryWarning') {
      cancelIdleUnmountTimerOnly();
      readyRef.current = false;
      pendingProcessRecoveryRef.current = false;
      if (AppState.currentState !== 'active') {
        if (Platform.OS === 'android') {
          // Android: keep the instance; silence only and reload on next trade.
          androidAudioStaleRef.current = true;
          return;
        }
        if (mountedRef.current) {
          pendingIdleUnmountRef.current = true;
        }
        return;
      }
      if (Platform.OS === 'android') {
        silenceAndroidAudioWebView();
        androidAudioStaleRef.current = true;
        return;
      }
      pendingIdleUnmountRef.current = false;
      stopAudioWebViewBeforeUnmount();
      setMounted(false);
    }
  }), [cancelIdleUnmountTimerOnly, silenceAndroidAudioWebView, stopAudioWebViewBeforeUnmount]);

  // Start the idle auto-unmount countdown whenever the hidden WebView mounts (or memory
  // conservation toggles) so the ~30-80 MB audio renderer process is reclaimed cleanly.
  // Preserve any pending deferred unmount flag across reactive `conserveMemory` flips.
  useEffect(() => {
    if (!mounted) {
      clearIdleUnmountTimer();
      return undefined;
    }
    if (pendingIdleUnmountRef.current) {
      return () => cancelIdleUnmountTimerOnly();
    }
    scheduleIdleUnmount();
    return () => cancelIdleUnmountTimerOnly();
  }, [cancelIdleUnmountTimerOnly, clearIdleUnmountTimer, conserveMemory, mounted, scheduleIdleUnmount]);

  // Resume iOS/Android Web Audio context cleanly when returning from background,
  // unmount on background transition when conserving memory (deferring to safe foreground
  // on low-RAM iOS to preserve the iOS Thread #0 suspension safety invariant), and apply any
  // deferred unmount or WKWebView/Chromium process-termination recovery only in foreground.
  useEffect(() => {
    if (!mounted) return undefined;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        clearIosResumeTeardownTimer();
        clearAndroidResumeReloadTimer();
        if (Platform.OS === 'android') {
          // Stop pending idle-silence timers on ALL Android devices (including
          // standard-RAM phones) before entering background so no timer fires
          // WebView evaluateJavascript IPC while backgrounded (`RTX5-MOBILE-3A`).
          cancelIdleUnmountTimerOnly();
        }
      }
      if (nextState === 'background' && shouldConserveDeviceMemory()) {
        cancelIdleUnmountTimerOnly();
        readyRef.current = false;
        pendingProcessRecoveryRef.current = false;
        if (Platform.OS === 'ios') {
          // Defer WKWebView teardown to safe foreground idle rather than tearing down
          // JSC/WebKit synchronously on `'background'` while iOS suspends Thread #0.
          pendingIdleUnmountRef.current = true;
          return;
        }
        if (Platform.OS === 'android') {
          // Android: keep the mounted instance across backgrounding instead of
          // destroying it; the renderer is paused by the OS while suspended.
          androidAudioStaleRef.current = true;
          return;
        }
        pendingIdleUnmountRef.current = false;
        stopAudioWebViewBeforeUnmount();
        setMounted(false);
        return;
      }
      if (nextState !== 'active') {
        return;
      }
      if (pendingIdleUnmountRef.current && Platform.OS === 'android') {
        // Android deferred teardown becomes a same-instance reload on resume,
        // deferred 1500ms past foreground return so the Chromium reload never
        // stalls the T+0 foreground burst. The instance is never unmounted
        // (#7905666263); the pending flag clears only when the reload fires.
        clearAndroidResumeReloadTimer();
        androidResumeReloadTimerRef.current = setTimeout(() => {
          androidResumeReloadTimerRef.current = null;
          if (AppState.currentState !== 'active' || !mountedRef.current) {
            return;
          }
          pendingIdleUnmountRef.current = false;
          reloadAndroidAudioWebView();
        }, 1500);
        return;
      }
      if ((pendingIdleUnmountRef.current || pendingProcessRecoveryRef.current) && Platform.OS === 'ios') {
        // Defer the pending WKWebView teardown/recovery 1000ms past foreground
        // resume so WebKit/JSC finalization never coincides with resume layout
        // on Thread #0; re-checked against still-active + still-mounted.
        clearIosResumeTeardownTimer();
        iosResumeTeardownTimerRef.current = setTimeout(() => {
          iosResumeTeardownTimerRef.current = null;
          if (AppState.currentState !== 'active' || !mountedRef.current) {
            return;
          }
          if (pendingIdleUnmountRef.current) {
            pendingIdleUnmountRef.current = false;
            pendingProcessRecoveryRef.current = false;
            readyRef.current = false;
            stopAudioWebViewBeforeUnmount();
            setMounted(false);
            return;
          }
          if (pendingProcessRecoveryRef.current) {
            pendingProcessRecoveryRef.current = false;
            readyRef.current = false;
            if (shouldConserveDeviceMemory()) {
              stopAudioWebViewBeforeUnmount();
              setMounted(false);
              return;
            }
            setGeneration((current) => current + 1);
          }
        }, 1000);
        return;
      }
      if (pendingIdleUnmountRef.current) {
        pendingIdleUnmountRef.current = false;
        pendingProcessRecoveryRef.current = false;
        readyRef.current = false;
        stopAudioWebViewBeforeUnmount();
        setMounted(false);
        return;
      }
      if (pendingProcessRecoveryRef.current) {
        pendingProcessRecoveryRef.current = false;
        readyRef.current = false;
        if (Platform.OS === 'android') {
          // Genuine Android renderer loss deferred from background: staggered
          // remount in a later commit, never destroy+create in one commit.
          scheduleAndroidStaggeredRemount();
          return;
        }
        if (shouldConserveDeviceMemory()) {
          stopAudioWebViewBeforeUnmount();
          setMounted(false);
          return;
        }
        setGeneration((current) => current + 1);
        return;
      }
      if (readyRef.current) {
        if (Platform.OS === 'android') {
          scheduleIdleUnmount();
        }
        try {
          webViewRef.current?.injectJavaScript(
            'if(typeof window.__rtx5ResumeAudio==="function"){window.__rtx5ResumeAudio();}true;',
          );
        } catch {
          // Best-effort resume only.
        }
      }
    });
    return () => sub.remove();
  }, [cancelIdleUnmountTimerOnly, clearAndroidResumeReloadTimer, clearIosResumeTeardownTimer, mounted, reloadAndroidAudioWebView, scheduleAndroidStaggeredRemount, scheduleIdleUnmount, stopAudioWebViewBeforeUnmount]);

  const playSound = useCallback((kind: TradeSoundKind) => {
    if (
      !useUserPreferences.getState().tradeSoundsEnabled ||
      isDeviceSilent() ||
      AppState.currentState !== 'active'
    ) {
      return;
    }
    scheduleIdleUnmount();
    const safeKind = kind === 'sell' ? 'sell' : kind === 'close' ? 'close' : 'buy';
    try {
      webViewRef.current?.injectJavaScript(
        `if(typeof window.__rtx5PlayTradeSound==="function"){window.__rtx5PlayTradeSound("${safeKind}");}true;`,
      );
    } catch {
      // Best-effort audio injection; never disturb trade execution.
    }
  }, [scheduleIdleUnmount]);

  const hostController = useMemo(
    () => ({
      isReady: () => readyRef.current && webViewRef.current !== null,
      play: playSound,
    }),
    [playSound],
  );

  // Register controller with the global sound engine while mounted.
  useEffect(() => {
    if (!mounted) {
      readyRef.current = false;
      return undefined;
    }
    return registerTradeSoundNativeHost(hostController);
  }, [hostController, mounted]);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    if (event?.nativeEvent?.data === 'SOUND_READY') {
      readyRef.current = true;
      flushPendingTradeSounds();
    }
  }, []);

  const handleLoadEnd = useCallback(() => {
    // Fallback ready latch in case postMessage arrived before ref attached.
    if (!readyRef.current) {
      readyRef.current = true;
      flushPendingTradeSounds();
    }
  }, []);

  const handleProcessTerminated = useCallback(() => {
    readyRef.current = false;
    // Never destroy/recreate WKWebView while backgrounded: on low-RAM / Low Power Mode
    // iOS devices Jetsam kills hidden WebContent processes ~15-20s after entering background,
    // and remounting immediately triggers in-process WebKit/JSC teardown while suspended.
    if (AppState.currentState !== 'active') {
      if (pendingIdleUnmountRef.current || shouldConserveDeviceMemory()) {
        pendingProcessRecoveryRef.current = false;
        pendingIdleUnmountRef.current = true;
        return;
      }
      pendingProcessRecoveryRef.current = true;
      return;
    }
    pendingProcessRecoveryRef.current = false;
    if (Platform.OS === 'android') {
      // Genuine renderer loss on Android: staggered remount (unmount, flush,
      // remount) so old and new WebViews never collide in one HWUI commit.
      scheduleAndroidStaggeredRemount();
      return;
    }
    if (shouldConserveDeviceMemory()) {
      stopAudioWebViewBeforeUnmount();
      setMounted(false);
      return;
    }
    setGeneration((current) => current + 1);
  }, [scheduleAndroidStaggeredRemount, stopAudioWebViewBeforeUnmount]);

  if (!mounted) {
    androidInitialAudioWebViewMountedRef.current = false;
    return null;
  }
  if (
    Platform.OS === 'android' &&
    !androidInitialAudioWebViewMountedRef.current &&
    AppState.currentState !== 'active'
  ) {
    return null;
  }
  if (Platform.OS === 'android') {
    androidInitialAudioWebViewMountedRef.current = true;
  }

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden={Platform.OS === 'ios' ? true : undefined}
      importantForAccessibility="no-hide-descendants"
      needsOffscreenAlphaCompositing={false}
      style={styles.hiddenHost}
    >
      <WebView
        key={`rtx5-trade-sound-${generation}`}
        ref={webViewRef}
        source={AUDIO_WEBVIEW_SOURCE}
        style={styles.hiddenWebView}
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={allowLocalAudioDocumentOnly}
        javaScriptEnabled={true}
        mediaPlaybackRequiresUserAction={false}
        androidLayerType="none"
        cacheEnabled={Platform.OS === 'android' ? false : undefined}
        cacheMode={Platform.OS === 'android' ? 'LOAD_NO_CACHE' : undefined}
        domStorageEnabled={false}
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        saveFormDataDisabled={true}
        scrollEnabled={false}
        bounces={false}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        onMessage={handleMessage}
        onLoadEnd={handleLoadEnd}
        onRenderProcessGone={handleProcessTerminated}
        onContentProcessDidTerminate={handleProcessTerminated}
        {...IOS_ONLY_AUDIO_WEBVIEW_PROPS}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hiddenHost: {
    position: 'absolute',
    width: 1,
    height: 1,
    top: 0,
    left: 0,
    opacity: 0,
    overflow: 'hidden',
  },
  hiddenWebView: {
    width: 1,
    height: 1,
    backgroundColor: 'transparent',
    opacity: 0,
  },
});
