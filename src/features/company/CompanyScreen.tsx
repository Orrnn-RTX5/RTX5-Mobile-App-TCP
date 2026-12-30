import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  BackHandler,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  WebView,
  type WebViewNavigation,
  type WebViewProps,
} from 'react-native-webview';

type CompanyWebViewErrorEvent = Parameters<NonNullable<WebViewProps['onError']>>[0];
type CompanyWebViewHttpErrorEvent = Parameters<NonNullable<WebViewProps['onHttpError']>>[0];
type CompanyWebViewLoadStartEvent = Parameters<NonNullable<WebViewProps['onLoadStart']>>[0];
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TEXT_METRICS,
} from '../../ui/theme/typography';
import {
  COMPANY_FALLBACK_MESSAGE,
  COMPANY_WEBVIEW_LOAD_TIMEOUT_MS,
  computeCompanyViewState,
  isCompanyMainDocumentHttpError,
  isIgnorableCompanyWebViewError,
  resolveCompanyUrl,
  shouldAllowCompanyWebViewNavigation,
  type CompanyBrokerConfigLike,
} from './companyRuntime';
import { getCompanyTheme } from './companyTheme';
import { RetainedLazyMount } from './RetainedLazyMount';

export interface CompanyScreenProps {
  /** URL to render inside the embedded Company pane. Defaults to https://orrnn.com. */
  url?: string;
  /** Optional broker configuration object containing a custom company/website URL. */
  brokerConfig?: CompanyBrokerConfigLike | null;
  /** True while the Company tab/screen is visible. Supports lazy first-open mounting. */
  active?: boolean;
  /** True when embedded inside a dock/tab pane (omits extra top safe-area inset). */
  embedded?: boolean;
}

const REFRESH_HIT_SLOP = { top: 6, bottom: 6, left: 8, right: 8 } as const;
const TABLET_MIN_WIDTH = 768;
const COMPANY_HIDE_VISIBILITY_JS =
  "(function(){try{window.dispatchEvent(new Event('blur'));document.dispatchEvent(new Event('visibilitychange'));}catch(_){}})();true;";

// Strictly iOS WKWebView props so Android Fabric never sees iOS-only props and
// iOS WebKit avoids safe-area inset churn & link-preview interaction overhead (`RTX5-MOBILE-4F`).
const IOS_ONLY_COMPANY_WEBVIEW_PROPS: Partial<WebViewProps> | undefined =
  Platform.OS === 'ios'
    ? {
        allowsLinkPreview: false,
        automaticallyAdjustContentInsets: false,
        contentInsetAdjustmentBehavior: 'never',
      }
    : undefined;

/**
 * Embedded Company WebView body rendered inside `RetainedLazyMount` so the
 * WebView is instantiated only on first activation and preserved across tab switches.
 */
const CompanyWebViewPane: React.FC<{
  url?: string;
  brokerConfig?: CompanyBrokerConfigLike | null;
  active: boolean;
  embedded: boolean;
}> = React.memo(({ url, brokerConfig, active, embedded }) => {
  const isDark = useIsDarkTheme();
  const theme = getCompanyTheme(isDark);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isTablet = width >= TABLET_MIN_WIDTH;

  const resolvedUrl = useMemo(
    () =>
      resolveCompanyUrl(
        url !== undefined
          ? { url }
          : { brokerConfig },
      ),
    [url, brokerConfig],
  );

  const [reloadNonce, setReloadNonce] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);

  const webViewRef = useRef<WebView | null>(null);
  const loadErrorRef = useRef<string | null>(null);
  const wasActiveRef = useRef(active);
  const activeRef = useRef(active);
  activeRef.current = active;
  const currentMainUrlRef = useRef<string | null>(resolvedUrl);
  const stoppedWhileLoadingRef = useRef(false);
  const pendingProcessTerminationRef = useRef(false);
  const spinValue = useRef(new Animated.Value(0)).current;
  const spinLoopRef = useRef<Animated.CompositeAnimation | null>(null);

  const updateLoadError = useCallback((nextError: string | null) => {
    loadErrorRef.current = nextError;
    setLoadError(nextError);
  }, []);

  const webViewSource = useMemo(
    () => (resolvedUrl ? { uri: resolvedUrl } : undefined),
    [resolvedUrl],
  );

  const viewState = useMemo(
    () =>
      computeCompanyViewState({
        resolvedUrl,
        reloadNonce,
        loadedKey,
        loadError,
      }),
    [resolvedUrl, reloadNonce, loadedKey, loadError],
  );

  const { frameKey, loading, hasError, showFallback } = viewState;

  // Reset error and navigation history if the target URL changes
  useEffect(() => {
    currentMainUrlRef.current = resolvedUrl;
    stoppedWhileLoadingRef.current = false;
    updateLoadError(null);
    setCanGoBack(false);
  }, [resolvedUrl, updateLoadError]);

  // Throttle hidden WebView immediately on active -> false before the retain grace timeout unmounts it.
  // If we stopped an in-flight load on hide, cleanly resume loading on return to active.
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (wasActive && !active) {
      if (loading && !loadErrorRef.current) {
        stoppedWhileLoadingRef.current = true;
      }
      if (AppState.currentState === 'active') {
        webViewRef.current?.stopLoading();
        webViewRef.current?.injectJavaScript(COMPANY_HIDE_VISIBILITY_JS);
      }
      return;
    }
    if (!wasActive && active && stoppedWhileLoadingRef.current && resolvedUrl && !loadErrorRef.current) {
      stoppedWhileLoadingRef.current = false;
      if (webViewRef.current) {
        webViewRef.current.reload();
      } else {
        setReloadNonce((n) => n + 1);
      }
    }
  }, [active, loading, resolvedUrl]);

  // Bounded load timeout while actively loading so hung connections surface a recoverable Retry card.
  useEffect(() => {
    if (!loading || !active || !resolvedUrl) {
      return undefined;
    }

    const timer = setTimeout(() => {
      if (loadErrorRef.current || !activeRef.current || AppState.currentState !== 'active') {
        return;
      }
      webViewRef.current?.stopLoading();
      updateLoadError('Request timed out. Please try again.');
    }, COMPANY_WEBVIEW_LOAD_TIMEOUT_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [loading, active, resolvedUrl, frameKey, updateLoadError]);

  // Smooth continuous icon rotation while loading (paused whenever AppState !== 'active'
  // so iOS/Android never keep a native CADisplayLink / Choreographer loop ticking in background)
  useEffect(() => {
    if (!loading || !active) {
      spinLoopRef.current?.stop();
      spinLoopRef.current = null;
      spinValue.setValue(0);
      return undefined;
    }

    const loop = Animated.loop(
      Animated.timing(spinValue, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    spinLoopRef.current = loop;

    const syncVisibility = (state: string) => {
      loop.stop();
      spinValue.setValue(0);
      if (state === 'active') {
        loop.reset();
        loop.start();
      }
    };

    syncVisibility(AppState.currentState);
    const appStateSub = AppState.addEventListener('change', syncVisibility);
    return () => {
      appStateSub.remove();
      loop.stop();
      spinLoopRef.current = null;
      spinValue.setValue(0);
    };
  }, [loading, active, spinValue]);

  const spinTransform = useMemo(
    () => ({
      transform: [
        {
          rotate: spinValue.interpolate({
            inputRange: [0, 1],
            outputRange: ['0deg', '360deg'],
          }),
        },
      ],
    }),
    [spinValue],
  );

  const handleReload = useCallback(() => {
    if (!resolvedUrl) return;
    const hadError = Boolean(loadErrorRef.current);
    stoppedWhileLoadingRef.current = false;
    currentMainUrlRef.current = resolvedUrl;
    updateLoadError(null);
    setCanGoBack(false);
    setLoadedKey(null);
    if (webViewRef.current && (!hadError || Platform.OS === 'android')) {
      webViewRef.current.reload();
      return;
    }
    setReloadNonce((n) => n + 1);
  }, [resolvedUrl, updateLoadError]);

  const handleLoadStart = useCallback((event: CompanyWebViewLoadStartEvent) => {
    const nextUrl = event.nativeEvent?.url;
    if (typeof nextUrl === 'string' && nextUrl.trim()) {
      currentMainUrlRef.current = nextUrl;
    }
  }, []);

  const handleLoadEnd = useCallback(() => {
    stoppedWhileLoadingRef.current = false;
    if (!loadErrorRef.current && frameKey) {
      setLoadedKey(frameKey);
    }
  }, [frameKey]);

  const handleError = useCallback(
    (event: CompanyWebViewErrorEvent) => {
      if (isIgnorableCompanyWebViewError(event.nativeEvent, activeRef.current)) {
        return;
      }
      const desc = event.nativeEvent?.description?.trim();
      updateLoadError(desc || 'Unable to load company page');
    },
    [updateLoadError],
  );

  const handleHttpError = useCallback(
    (event: CompanyWebViewHttpErrorEvent) => {
      const statusCode = event.nativeEvent?.statusCode ?? 0;
      const errUrl = event.nativeEvent?.url ?? '';
      // Strictly treat main-document HTTP >= 400 failures as page load errors (ignore subresource 404s like favicon)
      if (
        isCompanyMainDocumentHttpError({
          statusCode,
          errorUrl: errUrl,
          mainUrl: resolvedUrl,
          currentUrl: currentMainUrlRef.current,
        })
      ) {
        updateLoadError(`HTTP ${statusCode}`);
      }
    },
    [resolvedUrl, updateLoadError],
  );

  const handleProcessTerminated = useCallback(() => {
    // Never unmount/tear down WKWebView while backgrounded: defer recovery until
    // foreground return so iOS suspension never triggers in-process WebKit/JSC teardown.
    if (AppState.currentState !== 'active') {
      pendingProcessTerminationRef.current = true;
      return;
    }
    pendingProcessTerminationRef.current = false;
    updateLoadError('Page renderer interrupted');
  }, [updateLoadError]);

  // Recover a background-terminated Company WebView cleanly once the app returns to foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && pendingProcessTerminationRef.current) {
        pendingProcessTerminationRef.current = false;
        if (resolvedUrl) {
          updateLoadError(null);
          setCanGoBack(false);
          setLoadedKey(null);
          setReloadNonce((n) => n + 1);
        } else {
          updateLoadError('Page renderer interrupted');
        }
      }
    });
    return () => sub.remove();
  }, [resolvedUrl, updateLoadError]);

  const handleNavigationStateChange = useCallback((navState: WebViewNavigation) => {
    setCanGoBack(Boolean(navState.canGoBack));
    if (typeof navState.url === 'string' && navState.url.trim()) {
      currentMainUrlRef.current = navState.url;
    }
  }, []);

  const handleShouldStartLoadWithRequest = useCallback(
    (request: { url: string }) => shouldAllowCompanyWebViewNavigation(request.url),
    [],
  );

  // Android hardware Back button navigates WebView history when possible
  useEffect(() => {
    if (Platform.OS !== 'android' || !active || !canGoBack) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (webViewRef.current && canGoBack) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [active, canGoBack]);

  // Never instantiate a brand-new Android RNCWebView while backgrounded/paused
  // (`PreAllocateViewMountItem` -> `RNCWebView.<init>` Background ANR, `RTX5-MOBILE-4D`).
  // Once mounted, stay latched so backgrounding never unmounts the existing Android WebView.
  const [androidCompanyAppActive, setAndroidCompanyAppActive] = useState(
    () => Platform.OS !== 'android' || AppState.currentState === 'active',
  );
  const androidInitialCompanyWebViewMountedRef = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'android' || androidInitialCompanyWebViewMountedRef.current) {
      return undefined;
    }
    const syncActive = (nextState: string) => {
      setAndroidCompanyAppActive(nextState === 'active');
    };
    syncActive(AppState.currentState);
    const sub = AppState.addEventListener('change', syncActive);
    return () => sub.remove();
  }, [androidCompanyAppActive]);
  const deferAndroidInitialCompanyWebViewMount =
    Platform.OS === 'android'
    && !androidInitialCompanyWebViewMountedRef.current
    && (!androidCompanyAppActive || AppState.currentState !== 'active');

  const toolbarHeight = embedded && isTablet ? theme.toolbarHeightTablet : theme.toolbarHeightMobile;
  const topInset = embedded ? 0 : insets.top;
  const bottomInset = embedded ? 0 : insets.bottom;
  const canRenderWebView =
    Boolean(resolvedUrl && webViewSource)
    && (!hasError || Platform.OS === 'android')
    && !deferAndroidInitialCompanyWebViewMount;
  if (Platform.OS === 'android' && canRenderWebView) {
    androidInitialCompanyWebViewMountedRef.current = true;
  }
  const webViewKey = Platform.OS === 'android' ? 'android-company-webview' : frameKey;

  return (
    <View
      testID="company-tab"
      style={[
        styles.root,
        {
          backgroundColor: theme.bgContainer,
          paddingTop: topInset,
          paddingBottom: bottomInset,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      {/* Minimal MT5-Parity Top Toolbar (strictly right-aligned Loading status + Refresh button only) */}
      <View
        style={[
          styles.toolbar,
          {
            minHeight: toolbarHeight,
            backgroundColor: theme.bgToolbar,
            borderBottomColor: theme.borderToolbar,
          },
        ]}
      >
        {!showFallback ? (
          <View style={styles.toolbarMetaGroup}>
            {loading ? (
              <Text
                style={[styles.statusText, { color: theme.statusText }]}
                accessibilityLiveRegion="polite"
                numberOfLines={1}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
              >
                Loading…
              </Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh"
              onPress={handleReload}
              hitSlop={REFRESH_HIT_SLOP}
              latencyLabel="company.refresh"
              unstable_pressDelay={0}
              style={({ pressed }) => [
                styles.refreshBtn,
                {
                  backgroundColor: pressed ? theme.btnBgPressed : theme.btnBg,
                  borderColor: theme.btnBorder,
                },
              ]}
            >
              {({ pressed }) => (
                <>
                  <Animated.View style={spinTransform}>
                    <Ionicons
                      name="refresh"
                      size={13}
                      color={pressed ? theme.btnTextPressed : theme.btnText}
                    />
                  </Animated.View>
                  <Text
                    style={[
                      styles.refreshBtnText,
                      { color: pressed ? theme.btnTextPressed : theme.btnText },
                    ]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  >
                    Refresh
                  </Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}
      </View>

      {/* Full-Height Embedded Body */}
      <View style={[styles.body, { backgroundColor: theme.bgBody }]}>
        {showFallback ? (
          <View style={styles.centeredState}>
            <Text
              accessibilityRole="text"
              accessibilityLiveRegion="polite"
              style={[styles.fallbackText, { color: theme.fallbackStateText }]}
            >
              {COMPANY_FALLBACK_MESSAGE}
            </Text>
          </View>
        ) : (
          <>
            {canRenderWebView && webViewSource ? (
              <WebView
                ref={webViewRef}
                key={webViewKey}
                testID="company-webview"
                source={webViewSource}
                style={[styles.webView, { backgroundColor: theme.bgWebView }]}
                originWhitelist={['https://*']}
                allowFileAccess={false}
                mixedContentMode="never"
                javaScriptEnabled
                domStorageEnabled
                setSupportMultipleWindows={false}
                allowsBackForwardNavigationGestures
                pullToRefreshEnabled
                androidLayerType="none"
                {...IOS_ONLY_COMPANY_WEBVIEW_PROPS}
                onLoadStart={handleLoadStart}
                onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
                onLoadEnd={handleLoadEnd}
                onError={handleError}
                onHttpError={handleHttpError}
                onRenderProcessGone={handleProcessTerminated}
                onContentProcessDidTerminate={handleProcessTerminated}
                onNavigationStateChange={handleNavigationStateChange}
              />
            ) : null}
            {hasError ? (
              <View
                style={[
                  styles.centeredState,
                  Platform.OS === 'android' && [StyleSheet.absoluteFillObject, { backgroundColor: theme.bgBody }],
                ]}
                testID="company-error-view"
              >
                <View
                  style={[
                    styles.errorCard,
                    {
                      backgroundColor: theme.errorCardBg,
                      borderColor: theme.errorCardBorder,
                    },
                  ]}
                >
                  <Ionicons name="cloud-offline-outline" size={24} color={theme.statusText} />
                  <Text style={[styles.errorTitle, { color: theme.btnText }]}>
                    {COMPANY_FALLBACK_MESSAGE}
                  </Text>
                  <Text style={[styles.errorSubtitle, { color: theme.statusText }]}>
                    {loadError}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Retry"
                    onPress={handleReload}
                    latencyLabel="company.retry"
                    unstable_pressDelay={0}
                    style={[styles.retryBtn, { backgroundColor: theme.accent }]}
                  >
                    <Ionicons name="refresh" size={14} color="#FFFFFF" />
                    <Text
                      style={styles.retryBtnText}
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    >
                      Retry
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
});

/**
 * Active-prop controlled CompanyTab (usable inside retained tab hosts or tests
 * without requiring React Navigation focus context).
 */
export const CompanyTab: React.FC<CompanyScreenProps> = React.memo(({
  url,
  brokerConfig,
  active = true,
  embedded = false,
}) => (
  <RetainedLazyMount active={active}>
    <CompanyWebViewPane
      url={url}
      brokerConfig={brokerConfig}
      active={active}
      embedded={embedded}
    />
  </RetainedLazyMount>
));

/**
 * Navigation-connected CompanyScreen using React Navigation's `useIsFocused()`
 * when an explicit `active` prop is not provided.
 */
const FocusedCompanyScreen: React.FC<Omit<CompanyScreenProps, 'active'>> = React.memo(
  ({ url, brokerConfig, embedded = false }) => {
    const isFocused = useIsFocused();
    return (
      <CompanyTab
        url={url}
        brokerConfig={brokerConfig}
        active={isFocused}
        embedded={embedded}
      />
    );
  },
);

export const CompanyScreen: React.FC<CompanyScreenProps> = React.memo((props) => {
  if (typeof props.active === 'boolean') {
    return <CompanyTab {...props} />;
  }
  return (
    <FocusedCompanyScreen
      url={props.url}
      brokerConfig={props.brokerConfig}
      embedded={props.embedded}
    />
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  toolbar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderBottomWidth: 1,
  },
  toolbarMetaGroup: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 24,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 4,
    borderWidth: 1,
  },
  refreshBtnText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  body: {
    flex: 1,
  },
  webView: {
    flex: 1,
  },
  centeredState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  fallbackText: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  errorCard: {
    width: '100%',
    maxWidth: 320,
    borderRadius: 10,
    borderWidth: 1,
    padding: 16,
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  errorSubtitle: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 7,
    marginTop: 4,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
});
