// =============================================================================
// FILE: src/ui/components/TradeSoundHost.tsx
//
// Ultra-lightweight, zero-visual hidden WebView audio engine for Android & iOS
// trade execution sounds (Buy, Sell, Close Trade) over OTA updates.
//
// Lifecycle & RAM guarantees:
//   - Mounted inside `DeferredRootRetainedHosts` (0 ms Frame-0 startup cost).
//   - Returns `null` on Web (Web uses direct `globalThis.Audio` in `tradeSoundEngine`).
//   - Waits until the trader is logged in + 2.5 s post-paint idle (or wakes
//     instantly if a trade sound fires earlier) so guest mode uses 0 bytes.
//   - Uses `androidLayerType="none"` (0 offscreen GPU FBO memory) and releases
//     cleanly on OS `memoryWarning`, remounting transparently on the next trade.
//   - Keeps iOS-only WKWebView props strictly gated behind `Platform.OS === 'ios'`
//     so Android Fabric never encounters an unsupported prop cast.
// =============================================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

import {
  flushPendingTradeSounds,
  registerTradeSoundNativeHost,
  subscribeTradeSoundWakeup,
  type TradeSoundKind,
} from '../../services/tradeSoundEngine';
import { TRADE_SOUND_WEBVIEW_HTML } from '../../services/tradeSoundWav';
import { useUserPreferences } from '../../state/userPreferences';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';

const AUDIO_HOST_IDLE_PREWARM_MS = 2_500;

const AUDIO_WEBVIEW_SOURCE = {
  html: TRADE_SOUND_WEBVIEW_HTML,
  baseUrl: 'about:blank',
} as const;

// Strictly iOS-only WKWebView properties so Android Fabric never receives iOS props.
const IOS_ONLY_AUDIO_WEBVIEW_PROPS: Partial<WebViewProps> | undefined =
  Platform.OS === 'ios'
    ? {
        allowsInlineMediaPlayback: true,
        allowsLinkPreview: false,
        textInteractionEnabled: false,
        dataDetectorTypes: ['none'],
        incognito: true,
      }
    : undefined;

const allowLocalAudioDocumentOnly: NonNullable<WebViewProps['onShouldStartLoadWithRequest']> = (req) => {
  const url = req?.url ?? '';
  return url === 'about:blank' || url.startsWith('data:');
};

export const TradeSoundHost = memo(function TradeSoundHost() {
  if (Platform.OS === 'web') {
    return null;
  }

  return <NativeTradeSoundHost />;
});

function NativeTradeSoundHost() {
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const [mounted, setMounted] = useState(false);
  const [generation, setGeneration] = useState(0);
  const webViewRef = useRef<WebView | null>(null);
  const readyRef = useRef(false);

  // Lazy pre-warm 2.5 s after login while foregrounded so the first trade plays in <5 ms.
  useEffect(() => {
    if (!isLoggedIn || mounted) return undefined;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleWarm = () => {
      if (timer || AppState.currentState !== 'active') return;
      timer = setTimeout(() => {
        timer = null;
        if (AppState.currentState === 'active') {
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
  }, [isLoggedIn, mounted]);

  // Wake immediately if any Buy/Sell/Close executes before idle pre-warm or after memory eviction.
  useEffect(() => subscribeTradeSoundWakeup(() => {
    setMounted(true);
  }), []);

  // Release hidden WebView on severe memory pressure; it remounts transparently on the next trade.
  useEffect(() => registerMemoryPressureListener((reason) => {
    if (reason === 'memoryWarning') {
      readyRef.current = false;
      setMounted(false);
    }
  }), []);

  // Resume iOS/Android Web Audio context cleanly when returning from background.
  useEffect(() => {
    if (!mounted) return undefined;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && readyRef.current) {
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
  }, [mounted]);

  const playSound = useCallback((kind: TradeSoundKind) => {
    const safeKind = kind === 'sell' ? 'sell' : kind === 'close' ? 'close' : 'buy';
    try {
      webViewRef.current?.injectJavaScript(
        `if(typeof window.__rtx5PlayTradeSound==="function"){window.__rtx5PlayTradeSound("${safeKind}");}true;`,
      );
    } catch {
      // Best-effort audio injection; never disturb trade execution.
    }
  }, []);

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
    setGeneration((current) => current + 1);
  }, []);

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
    top: -2,
    left: -2,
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
