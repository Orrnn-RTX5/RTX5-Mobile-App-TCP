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
//   - Uses `androidLayerType="none"` (0 offscreen GPU FBO memory) and releases
//     cleanly on OS `memoryWarning`, remounting transparently on the next trade.
//   - Keeps iOS-only WKWebView props strictly gated behind `Platform.OS === 'ios'`
//     so Android Fabric never encounters an unsupported prop cast.
// =============================================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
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

  const cancelIdleUnmountTimerOnly = useCallback(() => {
    if (idleUnmountTimerRef.current) {
      clearTimeout(idleUnmountTimerRef.current);
      idleUnmountTimerRef.current = null;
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

  const scheduleIdleUnmount = useCallback(() => {
    clearIdleUnmountTimer();
    const idleUnmountMs = shouldConserveDeviceMemory()
      ? AUDIO_HOST_CONSERVE_IDLE_UNMOUNT_MS
      : AUDIO_HOST_IDLE_UNMOUNT_MS;
    idleUnmountTimerRef.current = setTimeout(() => {
      idleUnmountTimerRef.current = null;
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
  }, [clearIdleUnmountTimer, stopAudioWebViewBeforeUnmount]);

  // Clear the idle auto-unmount timer on unmount.
  useEffect(() => () => clearIdleUnmountTimer(), [clearIdleUnmountTimer]);

  // Release the hidden audio WebView immediately when trade sounds are muted.
  useEffect(() => {
    if (!tradeSoundsEnabled) {
      clearIdleUnmountTimer();
      readyRef.current = false;
      pendingProcessRecoveryRef.current = false;
      stopAudioWebViewBeforeUnmount();
      setMounted(false);
    }
  }, [clearIdleUnmountTimer, stopAudioWebViewBeforeUnmount, tradeSoundsEnabled]);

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
      if (needsReloadForExplicitTrade) {
        setGeneration((current) => current + 1);
      } else {
        setMounted(true);
      }
    }
  }), [scheduleIdleUnmount]);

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
        if (mountedRef.current) {
          pendingIdleUnmountRef.current = true;
        }
        return;
      }
      pendingIdleUnmountRef.current = false;
      stopAudioWebViewBeforeUnmount();
      setMounted(false);
    }
  }), [cancelIdleUnmountTimerOnly, stopAudioWebViewBeforeUnmount]);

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
        pendingIdleUnmountRef.current = false;
        stopAudioWebViewBeforeUnmount();
        setMounted(false);
        return;
      }
      if (nextState !== 'active') {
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
        return;
      }
      if (readyRef.current) {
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
  }, [cancelIdleUnmountTimerOnly, mounted, stopAudioWebViewBeforeUnmount]);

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
    if (shouldConserveDeviceMemory()) {
      stopAudioWebViewBeforeUnmount();
      setMounted(false);
      return;
    }
    setGeneration((current) => current + 1);
  }, [stopAudioWebViewBeforeUnmount]);

  if (!mounted) {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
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
