/**
 * FILE: scripts/patch-webview-android-stability.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Postinstall patch that makes react-native-webview@14.0.1 Android native
 *   code tear down safely and stay out of Android 12+ ScrollCapture, so a
 *   WebView unmount can no longer crash the app:
 *     1. `RNCWebView.java`: on Android 12+ (API 31+) the WebView is marked
 *        with `SCROLL_CAPTURE_HINT_EXCLUDE | SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS`
 *        so ScrollCapture never traverses the Chromium WebView subtree
 *        (fixes ScrollCaptureSearchResults NPE). `cleanupCallbacksAndDestroy()`
 *        becomes guarded and idempotent: every cleanup step is defensive,
 *        any fullscreen custom view is hidden first, the view is detached
 *        from its parent, `about:blank` is loaded to drop page/GPU
 *        resources, and the real `super.destroy()` is deferred by 64ms (on
 *        a main-looper Handler, so it still runs while detached) and runs
 *        at most once.
 *     2. `RNCWebViewWrapper.kt`: the wrapper (and its WebView child) get the
 *        same ScrollCapture exclusion in `init` on Android 12+.
 *     3. `RNCWebViewManagerImpl.kt`: `setAndroidLayerType()` skips redundant
 *        `setLayerType()` calls when the layer type is unchanged (no HWUI
 *        RenderNode invalidation on every Fabric commit), and
 *        `onDropViewInstance()` detaches the WebView from the wrapper, runs
 *        teardown, and only then clears the Chrome client, so a fullscreen
 *        custom view still gets its `onHideCustomView()` callback.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   - Automatically runs after `npm install` via `package.json` `postinstall`.
 *   - Manually via: node scripts/patch-webview-android-stability.js
 *   - The pure `patch*` functions are imported and fixture-tested by
 *     `src/utils/webviewAndroidStabilityFix.test.ts` without touching
 *     `node_modules/`.
 *
 * V3 (Sentry #7905666263, Native Build #103+):
 *   - `RNCWebView.java` gains `onDetachedFromWindow()`/`onAttachedToWindow()`
 *     pause/resume hooks, a two-Choreographer-frame + 64ms deferred
 *     `performFinalSuperDestroy()` (96ms direct fallback when Choreographer
 *     throws), and a `destroy()` that routes through
 *     `cleanupCallbacksAndDestroy()` instead of destroying synchronously.
 *   - `RNCWebViewManagerImpl.kt` clamps `"hardware"` to `LAYER_TYPE_NONE`
 *     on Android (keeping the redundant-setLayerType dedup guard), so no JS
 *     bundle can ever re-arm `LAYER_TYPE_HARDWARE` FBO churn.
 *
 * SAFETY NOTE:
 *   Every patch checks for its `RTX5-WEBVIEW-ANDROID-STABILITY-V3` marker before
 *   writing, so running this script multiple times is safe (idempotent). A
 *   file carrying only the v2 `RTX5-WEBVIEW-ANDROID-STABILITY-V2` marker, or
 *   only the v1 `RTX5-WEBVIEW-ANDROID-STABILITY` marker, is upgraded in place
 *   to v3. By default, any missing file or drifted snippet FAILS LOUDLY
 *   (non-zero exit) so a future react-native-webview upgrade cannot silently
 *   re-arm these Android WebView crashes. Set
 *   `RTX5_ALLOW_WEBVIEW_PATCH_SKIP=1` only when intentionally auditing a
 *   react-native-webview upgrade.
 */

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');

// Marker present in every v3-patched file so re-runs are no-ops. The v1
// marker is a prefix of both versioned markers, so older files are detected
// by checking v3 first, then v2, then the bare legacy constant.
const MARKER = 'RTX5-WEBVIEW-ANDROID-STABILITY-V3';
const V2_MARKER = 'RTX5-WEBVIEW-ANDROID-STABILITY-V2';
const LEGACY_MARKER = 'RTX5-WEBVIEW-ANDROID-STABILITY';

// Rewrite every bare v1 marker (not already followed by "-V2"/"-V3") to the
// v2 marker, so an upgraded file carries only v2 markers afterwards.
function upgradeLegacyMarkers(source) {
  return source.replace(/RTX5-WEBVIEW-ANDROID-STABILITY(?!-V[23])/g, V2_MARKER);
}

// Rewrite every v2 (or bare v1) marker to the v3 marker, so an upgraded file
// carries only v3 markers afterwards.
function upgradeMarkersToV3(source) {
  return source
    .replace(/RTX5-WEBVIEW-ANDROID-STABILITY-V2/g, MARKER)
    .replace(/RTX5-WEBVIEW-ANDROID-STABILITY(?!-V3)/g, MARKER);
}

// ---------------------------------------------------------------------------
// Pure source-to-source transforms (exported for fixture tests).
// Each returns the input unchanged when its marker is already present and
// throws when neither the marker nor the exact original snippet is found,
// so unexpected upstream changes fail loudly in tests instead of silently.
// ---------------------------------------------------------------------------

// Insert `importLine` right after `anchorLine` unless it is already present.
// Throws when the import is missing and its anchor drifted away.
function ensureImport(source, importLine, anchorLine, label) {
  if (source.includes(importLine)) return source;
  if (!source.includes(anchorLine)) {
    throw new Error(`${label} import anchor changed; could not add ${importLine}.`);
  }
  return source.replace(anchorLine, `${anchorLine}\n${importLine}`);
}

// Upgrade a v1-patched RNCWebView.java to v2 in place: add the Handler and
// Looper imports, hide any fullscreen custom view before clearing the
// Chrome client in cleanupCallbacksAndDestroy(), schedule the deferred
// destroy on a main-looper Handler instead of the detached View, and bump
// every marker to v2. Throws when a v1 snippet drifted.
function upgradeRncWebViewJavaV1ToV2(source) {
  let next = source;
  next = ensureImport(next, 'import android.os.Handler;', 'import android.os.Build;', 'RNCWebView.java');
  next = ensureImport(next, 'import android.os.Looper;', 'import android.os.Handler;', 'RNCWebView.java');

  const beforeChromeClient = '        try { setWebChromeClient(null); } catch (Throwable ignored) {}';
  const afterChromeClient = `        try {
            if (mWebChromeClient != null) {
                mWebChromeClient.onHideCustomView();
                mWebChromeClient = null;
            }
        } catch (Throwable ignored) {}
        try { setWebChromeClient(null); } catch (Throwable ignored) {}`;
  if (!next.includes(beforeChromeClient)) {
    throw new Error('RNCWebView.java v1 setWebChromeClient(null) snippet changed; v1-to-v2 upgrade could not be applied.');
  }
  next = next.replace(beforeChromeClient, afterChromeClient);

  const beforeDelayed = '            if (!postDelayed(destroyRunnable, 64L)) {';
  const afterDelayed = '            if (!new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 64L)) {';
  if (!next.includes(beforeDelayed)) {
    throw new Error('RNCWebView.java v1 postDelayed snippet changed; v1-to-v2 upgrade could not be applied.');
  }
  next = next.replace(beforeDelayed, afterDelayed);

  return upgradeLegacyMarkers(next);
}

// Upgrade a v2-patched RNCWebView.java to v3 in place: add the Choreographer
// import, pause on detach / resume on attach, guard the cleanup body, wait
// for two Choreographer frames + 64ms before the deferred destroy (96ms
// direct fallback), route a direct destroy() through cleanup, and move the
// single super.destroy() into performFinalSuperDestroy(). Tolerates the
// abbreviated v1-upgraded shape (no guard fields, no destroy() override, no
// destroyRunnable definition) so v1 files upgrade cleanly too. Throws when a
// v2 snippet drifted.
function upgradeRncWebViewJavaV2ToV3(source) {
  let next = ensureImport(source, 'import android.view.Choreographer;', 'import android.os.Build;', 'RNCWebView.java');

  // Guard fields: a v1-upgraded file may not have them yet.
  if (!next.includes('private boolean mRtx5Destroyed = false;')) {
    const v3Fields = `    // RTX5-WEBVIEW-ANDROID-STABILITY-V3: idempotent teardown guards (see
    // cleanupCallbacksAndDestroy() and destroy() below).
    private boolean mRtx5Destroyed = false;
    private boolean mRtx5SuperDestroyed = false;`;
    const fieldAnchor = '    protected boolean nestedScrollEnabled = false;';
    if (next.includes(fieldAnchor)) {
      next = next.replace(fieldAnchor, `${fieldAnchor}\n${v3Fields}`);
    } else if (next.includes('public class RNCWebView {')) {
      next = next.replace('public class RNCWebView {', `public class RNCWebView {\n${v3Fields}`);
    } else {
      throw new Error('RNCWebView.java fields anchor changed; v2-to-v3 upgrade could not be applied.');
    }
  }

  // Pause Chromium on temporary detachment (before HWUI tears down
  // RenderNodes) and resume on re-attach, unless teardown already ran.
  if (!next.includes('onDetachedFromWindow')) {
    const cleanupAnchor = '    protected void cleanupCallbacksAndDestroy() {';
    if (!next.includes(cleanupAnchor)) {
      throw new Error('RNCWebView.java cleanupCallbacksAndDestroy() anchor changed; v2-to-v3 upgrade could not be applied.');
    }
    const hooks = `    // RTX5-WEBVIEW-ANDROID-STABILITY-V3: pause Chromium before HWUI tears
    // down RenderNodes on temporary detachment, and resume on re-attach
    // only while teardown has not run.
    @Override
    protected void onDetachedFromWindow() {
        super.onDetachedFromWindow();
        try { onPause(); } catch (Throwable ignored) {}
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        if (!mRtx5Destroyed && !mRtx5SuperDestroyed) {
            try { onResume(); } catch (Throwable ignored) {}
        }
    }

${cleanupAnchor}`;
    next = next.replace(cleanupAnchor, hooks);
  }

  // Idempotent guard inside cleanup (v1-upgraded files lack it).
  if (!next.includes('if (mRtx5Destroyed) {')) {
    const cleanupOpen = '    protected void cleanupCallbacksAndDestroy() {\n';
    if (!next.includes(cleanupOpen)) {
      throw new Error('RNCWebView.java cleanupCallbacksAndDestroy() opening changed; v2-to-v3 upgrade could not be applied.');
    }
    next = next.replace(
      cleanupOpen,
      `${cleanupOpen}        // RTX5-WEBVIEW-ANDROID-STABILITY-V3: idempotent teardown guard.\n        if (mRtx5Destroyed) {\n            return;\n        }\n        mRtx5Destroyed = true;\n`,
    );
  }

  // Deferred destroy tail: two Choreographer frames let the HWUI
  // RenderThread flush in-flight DrawGL functors, then the usual 64ms
  // main-looper deferral runs performFinalSuperDestroy() exactly once.
  const afterTail = `        final Runnable destroyRunnable = new Runnable() {
            @Override
            public void run() {
                performFinalSuperDestroy();
            }
        };
        // RTX5-WEBVIEW-ANDROID-STABILITY-V3: wait for two Choreographer
        // frames so the HWUI RenderThread finishes flushing in-flight
        // DrawGL functors before glDeleteTextures runs inside super.destroy().
        try {
            Choreographer.getInstance().postFrameCallback(new Choreographer.FrameCallback() {
                @Override
                public void doFrame(long frameTimeNanos) {
                    Choreographer.getInstance().postFrameCallback(new Choreographer.FrameCallback() {
                        @Override
                        public void doFrame(long frameTimeNanos2) {
                            new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 64L);
                        }
                    });
                }
            });
        } catch (Throwable ignored) {
            new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 96L);
        }`;
  const beforeTail = `        final Runnable destroyRunnable = new Runnable() {
            @Override
            public void run() {
                destroy();
            }
        };
        try {
            if (!new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 64L)) {
                destroy();
            }
        } catch (Throwable ignored) {
            destroy();
        }`;
  const beforeTailShort = `        try {
            if (!new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 64L)) {
                destroy();
            }
        } catch (Throwable ignored) {
            destroy();
        }`;
  if (next.includes(beforeTail)) {
    next = next.replace(beforeTail, afterTail);
  } else if (next.includes(beforeTailShort)) {
    next = next.replace(beforeTailShort, afterTail);
  } else {
    throw new Error('RNCWebView.java v2 deferred destroy tail changed; v2-to-v3 upgrade could not be applied.');
  }

  // destroy() routing + the single-super.destroy() helper. A v1-shaped file
  // has no destroy() override at all, so insert the pair before the class
  // closing brace instead.
  const beforeDestroy = `    @Override
    public void destroy() {
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: super.destroy() runs at most once,
        // no matter how many teardown paths race to call destroy().
        if (mRtx5SuperDestroyed) {
            return;
        }
        mRtx5SuperDestroyed = true;
        try {
            if (mWebChromeClient != null) {
                mWebChromeClient.onHideCustomView();
            }
        } catch (Throwable ignored) {}
        super.destroy();
    }`;
  const afterDestroy = `    @Override
    public void destroy() {
        // RTX5-WEBVIEW-ANDROID-STABILITY-V3: a direct destroy() while still
        // attached (or before cleanupCallbacksAndDestroy() ran) routes
        // through the deferred teardown instead of destroying synchronously.
        if (!mRtx5Destroyed) {
            cleanupCallbacksAndDestroy();
            return;
        }
        performFinalSuperDestroy();
    }

    private void performFinalSuperDestroy() {
        // RTX5-WEBVIEW-ANDROID-STABILITY-V3: super.destroy() runs at most
        // once, no matter how many teardown paths race to destroy.
        if (mRtx5SuperDestroyed) {
            return;
        }
        mRtx5SuperDestroyed = true;
        try {
            if (mWebChromeClient != null) {
                mWebChromeClient.onHideCustomView();
            }
        } catch (Throwable ignored) {}
        super.destroy();
    }`;
  if (next.includes(beforeDestroy)) {
    next = next.replace(beforeDestroy, afterDestroy);
  } else if (!next.includes('private void performFinalSuperDestroy()')) {
    const lastBrace = next.lastIndexOf('}');
    if (lastBrace === -1) {
      throw new Error('RNCWebView.java class closing brace changed; v2-to-v3 upgrade could not be applied.');
    }
    next = `${next.slice(0, lastBrace)}${afterDestroy}\n${next.slice(lastBrace)}`;
  }

  return upgradeMarkersToV3(next);
}

// Make RNCWebView teardown safe/idempotent, exclude it from Android 12+
// ScrollCapture, and ensure the imports those changes need are present
// exactly once.
function patchRncWebViewJava(source) {
  if (source.includes(MARKER)) return source;
  if (source.includes(V2_MARKER)) return upgradeRncWebViewJavaV2ToV3(source);
  // Pristine upstream or a v1-patched file: first reach the v2 shape, then
  // apply the same v2-to-v3 upgrade so every path lands on identical V3 code.
  const v2Source = source.includes(LEGACY_MARKER)
    ? upgradeRncWebViewJavaV1ToV2(source)
    : patchRncWebViewJavaFromPristine(source);
  return upgradeRncWebViewJavaV2ToV3(v2Source);
}

function patchRncWebViewJavaFromPristine(source) {
  let next = source;
  // Required imports, each added only when missing (View is already imported
  // by upstream 14.0.1, so it must never be duplicated).
  next = ensureImport(next, 'import android.os.Build;', 'import android.net.Uri;', 'RNCWebView.java');
  next = ensureImport(next, 'import android.os.Handler;', 'import android.os.Build;', 'RNCWebView.java');
  next = ensureImport(next, 'import android.os.Looper;', 'import android.os.Handler;', 'RNCWebView.java');
  next = ensureImport(next, 'import android.view.View;', 'import android.view.MotionEvent;', 'RNCWebView.java');
  next = ensureImport(next, 'import android.view.ViewGroup;', 'import android.view.View;', 'RNCWebView.java');
  next = ensureImport(next, 'import android.view.ViewParent;', 'import android.view.ViewGroup;', 'RNCWebView.java');

  const beforeFields = '    protected boolean nestedScrollEnabled = false;';
  const afterFields = `    protected boolean nestedScrollEnabled = false;
    // RTX5-WEBVIEW-ANDROID-STABILITY-V2: idempotent teardown guards (see
    // cleanupCallbacksAndDestroy() and destroy() below).
    private boolean mRtx5Destroyed = false;
    private boolean mRtx5SuperDestroyed = false;`;
  if (!next.includes(beforeFields)) {
    throw new Error('RNCWebView.java fields snippet changed; teardown guard patch could not be applied.');
  }
  next = next.replace(beforeFields, afterFields);

  const beforeCtor = `    public RNCWebView(ThemedReactContext reactContext) {
        super(reactContext);
        mMessagingJSModule = ((ThemedReactContext) this.getContext()).getReactApplicationContext().getJSModule(RNCWebViewMessagingModule.class);
        progressChangedFilter = new ProgressChangedFilter();
    }`;
  const afterCtor = `    public RNCWebView(ThemedReactContext reactContext) {
        super(reactContext);
        mMessagingJSModule = ((ThemedReactContext) this.getContext()).getReactApplicationContext().getJSModule(RNCWebViewMessagingModule.class);
        progressChangedFilter = new ProgressChangedFilter();
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: Android 12+ ScrollCapture must never
        // traverse Chromium WebViews (ScrollCaptureSearchResults NPE). Excluding
        // this view and its descendants keeps capture off the WebView subtree.
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setScrollCaptureHint(View.SCROLL_CAPTURE_HINT_EXCLUDE | View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS);
            }
        } catch (Throwable ignored) {
        }
    }`;
  if (!next.includes(beforeCtor)) {
    throw new Error('RNCWebView.java constructor snippet changed; ScrollCapture patch could not be applied.');
  }
  next = next.replace(beforeCtor, afterCtor);

  const beforeTeardown = `    protected void cleanupCallbacksAndDestroy() {
        setWebViewClient(null);
        destroy();
    }

    @Override
    public void destroy() {
        if (mWebChromeClient != null) {
            mWebChromeClient.onHideCustomView();
        }
        super.destroy();
    }`;
  const afterTeardown = `    protected void cleanupCallbacksAndDestroy() {
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: safe, idempotent teardown. Every
        // step is defensive, and the real super.destroy() is deferred by
        // 64ms (and runs at most once) so Chromium/GPU resources are not
        // torn down synchronously on the unmount path. The delay runs on a
        // main-looper Handler, not on this View: after removeView(this) the
        // view is detached, and View.postDelayed would only queue onto the
        // view run queue (executed only if re-attached), leaking the WebView.
        if (mRtx5Destroyed) {
            return;
        }
        mRtx5Destroyed = true;
        try { stopLoading(); } catch (Throwable ignored) {}
        try { onPause(); } catch (Throwable ignored) {}
        try { setWebViewClient(null); } catch (Throwable ignored) {}
        // Hide any fullscreen custom view before clearing the Chrome client,
        // so onHideCustomView() still runs and restores system UI.
        try {
            if (mWebChromeClient != null) {
                mWebChromeClient.onHideCustomView();
                mWebChromeClient = null;
            }
        } catch (Throwable ignored) {}
        try { setWebChromeClient(null); } catch (Throwable ignored) {}
        try { setDownloadListener(null); } catch (Throwable ignored) {}
        try { setVisibility(View.GONE); } catch (Throwable ignored) {}
        try {
            ViewParent parent = getParent();
            if (parent instanceof ViewGroup) {
                ((ViewGroup) parent).removeView(this);
            }
        } catch (Throwable ignored) {}
        try { loadUrl("about:blank"); } catch (Throwable ignored) {}
        final Runnable destroyRunnable = new Runnable() {
            @Override
            public void run() {
                destroy();
            }
        };
        try {
            if (!new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 64L)) {
                destroy();
            }
        } catch (Throwable ignored) {
            destroy();
        }
    }

    @Override
    public void destroy() {
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: super.destroy() runs at most once,
        // no matter how many teardown paths race to call destroy().
        if (mRtx5SuperDestroyed) {
            return;
        }
        mRtx5SuperDestroyed = true;
        try {
            if (mWebChromeClient != null) {
                mWebChromeClient.onHideCustomView();
            }
        } catch (Throwable ignored) {}
        super.destroy();
    }`;
  if (!next.includes(beforeTeardown)) {
    throw new Error('RNCWebView.java cleanupCallbacksAndDestroy()/destroy() snippet changed; teardown patch could not be applied.');
  }
  return next.replace(beforeTeardown, afterTeardown);
}

// Exclude the wrapper subtree (and the WebView child) from Android 12+
// ScrollCapture in `init`, ensuring Build/View imports exist exactly once.
function patchRncWebViewWrapperKt(source) {
  if (source.includes(MARKER)) return source;
  // The v1 and v2 wrapper patches are identical apart from the marker text,
  // so every older shape upgrades by reaching v2 first, then bumping to v3.
  if (source.includes(V2_MARKER)) return upgradeMarkersToV3(source);
  if (source.includes(LEGACY_MARKER)) return upgradeMarkersToV3(upgradeLegacyMarkers(source));
  return upgradeMarkersToV3(patchRncWebViewWrapperKtFromPristine(source));
}

function patchRncWebViewWrapperKtFromPristine(source) {
  let next = source;
  next = ensureImport(next, 'import android.os.Build', 'import android.graphics.Color', 'RNCWebViewWrapper.kt');
  next = ensureImport(next, 'import android.view.View', 'import android.os.Build', 'RNCWebViewWrapper.kt');

  const beforeInit = `  init {
    // We make the WebView as transparent on top of the container,
    // and let React Native sets background color for the container.
    webView.setBackgroundColor(Color.TRANSPARENT)
    addView(webView)
  }`;
  const afterInit = `  init {
    // We make the WebView as transparent on top of the container,
    // and let React Native sets background color for the container.
    webView.setBackgroundColor(Color.TRANSPARENT)
    addView(webView)
    // RTX5-WEBVIEW-ANDROID-STABILITY-V2: Android 12+ ScrollCapture must never
    // traverse Chromium WebViews (ScrollCaptureSearchResults NPE), so exclude
    // both the WebView and this wrapper subtree from scroll capture.
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        webView.scrollCaptureHint = View.SCROLL_CAPTURE_HINT_EXCLUDE or View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS
        scrollCaptureHint = View.SCROLL_CAPTURE_HINT_EXCLUDE or View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS
      }
    } catch (_: Throwable) {}
  }`;
  if (!next.includes(beforeInit)) {
    throw new Error('RNCWebViewWrapper.kt init snippet changed; ScrollCapture patch could not be applied.');
  }
  return next.replace(beforeInit, afterInit);
}

// Upgrade a v1-patched RNCWebViewManagerImpl.kt to v2 in place: in
// onDropViewInstance() the Chrome client is no longer cleared before
// teardown (that skipped onHideCustomView() for an active fullscreen
// custom view); instead the WebView is detached, teardown runs, and only
// then is the client reference dropped. Throws when the v1 snippet drifted.
function upgradeRncWebViewManagerImplV1ToV2(source) {
  const beforeDropV1 = `    fun onDropViewInstance(viewWrapper: RNCWebViewWrapper) {
        val webView = viewWrapper.webView
        webView.themedReactContext.removeLifecycleEventListener(webView)
        // RTX5-WEBVIEW-ANDROID-STABILITY: clear the Chrome client and detach
        // the WebView from the wrapper BEFORE teardown, so no callback or
        // canvas draw can race cleanupCallbacksAndDestroy().
        webView.mWebChromeClient = null
        try { viewWrapper.removeView(webView) } catch (_: Throwable) {}
        webView.cleanupCallbacksAndDestroy()
    }`;
  const afterDropV2 = `    fun onDropViewInstance(viewWrapper: RNCWebViewWrapper) {
        val webView = viewWrapper.webView
        webView.themedReactContext.removeLifecycleEventListener(webView)
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: detach the WebView from the
        // wrapper, run teardown (cleanupCallbacksAndDestroy() hides any
        // fullscreen custom view via onHideCustomView() before clearing the
        // Chrome client), and only then drop the client reference.
        try { viewWrapper.removeView(webView) } catch (_: Throwable) {}
        webView.cleanupCallbacksAndDestroy()
        webView.mWebChromeClient = null
    }`;
  if (!source.includes(beforeDropV1)) {
    throw new Error('RNCWebViewManagerImpl.kt v1 onDropViewInstance() snippet changed; v1-to-v2 upgrade could not be applied.');
  }
  return upgradeLegacyMarkers(source.replace(beforeDropV1, afterDropV2));
}

// Upgrade a v2-patched RNCWebViewManagerImpl.kt to v3 in place: clamp the
// `"hardware"` layer type to LAYER_TYPE_NONE on Android (keeping the dedup
// guard), so no JS bundle or fallback can ever re-arm FBO
// LAYER_TYPE_HARDWARE churn on MediaTek/Android HWUI. Accepts both the v2
// layer block (with guard) and the pristine block (no guard, hardware) so a
// v1 file whose layer function was never patched upgrades cleanly too.
// Throws when the layer function drifted; a fragment without the function
// at all (drop-only fixture) just gets its markers bumped.
function upgradeRncWebViewManagerImplV2ToV3(source) {
  const beforeLayerV2 = `    fun setAndroidLayerType(viewWrapper: RNCWebViewWrapper, layerTypeString: String?) {
        val view = viewWrapper.webView
        val layerType = when (layerTypeString) {
            "hardware" -> View.LAYER_TYPE_HARDWARE
            "software" -> View.LAYER_TYPE_SOFTWARE
            else -> View.LAYER_TYPE_NONE
        }
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: skip redundant setLayerType calls so
        // an unchanged layer type does not invalidate the HWUI RenderNode on
        // every Fabric commit.
        if (view.layerType == layerType) {
            return
        }
        view.setLayerType(layerType, null)
    }`;
  const beforeLayerPristine = `    fun setAndroidLayerType(viewWrapper: RNCWebViewWrapper, layerTypeString: String?) {
        val view = viewWrapper.webView
        val layerType = when (layerTypeString) {
            "hardware" -> View.LAYER_TYPE_HARDWARE
            "software" -> View.LAYER_TYPE_SOFTWARE
            else -> View.LAYER_TYPE_NONE
        }
        view.setLayerType(layerType, null)
    }`;
  const afterLayerV3 = `    fun setAndroidLayerType(viewWrapper: RNCWebViewWrapper, layerTypeString: String?) {
        val view = viewWrapper.webView
        val layerType = when (layerTypeString) {
            "hardware" -> View.LAYER_TYPE_NONE
            "software" -> View.LAYER_TYPE_SOFTWARE
            else -> View.LAYER_TYPE_NONE
        }
        // RTX5-WEBVIEW-ANDROID-STABILITY-V3: "hardware" is clamped to
        // LAYER_TYPE_NONE on Android so no JS bundle can re-arm FBO
        // LAYER_TYPE_HARDWARE churn, and the dedup guard below skips
        // redundant setLayerType() calls entirely.
        if (view.layerType == layerType) {
            return
        }
        view.setLayerType(layerType, null)
    }`;
  let next = source;
  if (next.includes(beforeLayerV2)) {
    next = next.replace(beforeLayerV2, afterLayerV3);
  } else if (next.includes(beforeLayerPristine)) {
    next = next.replace(beforeLayerPristine, afterLayerV3);
  } else if (next.includes('fun setAndroidLayerType')) {
    throw new Error('RNCWebViewManagerImpl.kt setAndroidLayerType() snippet changed; v2-to-v3 upgrade could not be applied.');
  }
  return upgradeMarkersToV3(next);
}

// Skip redundant setLayerType() calls (no HWUI RenderNode invalidation when
// the layer type is unchanged) and, in onDropViewInstance(), detach the
// WebView, run teardown, then clear the Chrome client.
function patchRncWebViewManagerImplKt(source) {
  if (source.includes(MARKER)) return source;
  if (source.includes(V2_MARKER)) return upgradeRncWebViewManagerImplV2ToV3(source);
  // Pristine upstream or a v1-patched file: first reach the v2 shape, then
  // apply the same v2-to-v3 upgrade so every path lands on identical V3 code.
  const v2Source = source.includes(LEGACY_MARKER)
    ? upgradeRncWebViewManagerImplV1ToV2(source)
    : patchRncWebViewManagerImplFromPristine(source);
  return upgradeRncWebViewManagerImplV2ToV3(v2Source);
}

function patchRncWebViewManagerImplFromPristine(source) {
  let next = source;

  const beforeLayerType = `    fun setAndroidLayerType(viewWrapper: RNCWebViewWrapper, layerTypeString: String?) {
        val view = viewWrapper.webView
        val layerType = when (layerTypeString) {
            "hardware" -> View.LAYER_TYPE_HARDWARE
            "software" -> View.LAYER_TYPE_SOFTWARE
            else -> View.LAYER_TYPE_NONE
        }
        view.setLayerType(layerType, null)
    }`;
  const afterLayerType = `    fun setAndroidLayerType(viewWrapper: RNCWebViewWrapper, layerTypeString: String?) {
        val view = viewWrapper.webView
        val layerType = when (layerTypeString) {
            "hardware" -> View.LAYER_TYPE_HARDWARE
            "software" -> View.LAYER_TYPE_SOFTWARE
            else -> View.LAYER_TYPE_NONE
        }
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: skip redundant setLayerType calls so
        // an unchanged layer type does not invalidate the HWUI RenderNode on
        // every Fabric commit.
        if (view.layerType == layerType) {
            return
        }
        view.setLayerType(layerType, null)
    }`;
  if (!next.includes(beforeLayerType)) {
    throw new Error('RNCWebViewManagerImpl.kt setAndroidLayerType() snippet changed; layer type patch could not be applied.');
  }
  next = next.replace(beforeLayerType, afterLayerType);

  const beforeDrop = `    fun onDropViewInstance(viewWrapper: RNCWebViewWrapper) {
        val webView = viewWrapper.webView
        webView.themedReactContext.removeLifecycleEventListener(webView)
        webView.cleanupCallbacksAndDestroy()
        webView.mWebChromeClient = null
    }`;
  const afterDrop = `    fun onDropViewInstance(viewWrapper: RNCWebViewWrapper) {
        val webView = viewWrapper.webView
        webView.themedReactContext.removeLifecycleEventListener(webView)
        // RTX5-WEBVIEW-ANDROID-STABILITY-V2: detach the WebView from the
        // wrapper, run teardown (cleanupCallbacksAndDestroy() hides any
        // fullscreen custom view via onHideCustomView() before clearing the
        // Chrome client), and only then drop the client reference.
        try { viewWrapper.removeView(webView) } catch (_: Throwable) {}
        webView.cleanupCallbacksAndDestroy()
        webView.mWebChromeClient = null
    }`;
  if (!next.includes(beforeDrop)) {
    throw new Error('RNCWebViewManagerImpl.kt onDropViewInstance() snippet changed; teardown order patch could not be applied.');
  }
  return next.replace(beforeDrop, afterDrop);
}

// ---------------------------------------------------------------------------
// File runner (only when executed directly, never on import by tests).
// ---------------------------------------------------------------------------

const ALLOW_SKIP_VALUES = new Set(['1', 'true', 'yes']);

function isSkipModeEnabled(env = process.env) {
  return ALLOW_SKIP_VALUES.has(
    String(env.RTX5_ALLOW_WEBVIEW_PATCH_SKIP ?? '').trim().toLowerCase(),
  );
}

// Reads one target file, applies its transform, writes only on a real diff,
// and logs a clear line per file. Fails loudly in non-skip mode when a target
// file is missing or its expected snippet drifted so the Android WebView
// stability fixes cannot silently regress after a react-native-webview upgrade.
function patchFileOnce(absolutePath, label, transform, options = {}) {
  const allowSkip = Boolean(options.allowSkip);
  if (!fs.existsSync(absolutePath)) {
    const message = `WebView Android stability patch failed (missing file): ${label} (${absolutePath})`;
    if (allowSkip) {
      console.warn(`[postinstall] ${message} - skipped via RTX5_ALLOW_WEBVIEW_PATCH_SKIP.`);
      return { ok: true, skipped: true };
    }
    console.error(`[postinstall] ERROR: ${message}`);
    return { ok: false, error: message };
  }
  const source = fs.readFileSync(absolutePath, 'utf8');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const normalizedSource = source.replace(/\r\n/g, '\n');
  let patched;
  try {
    patched = transform(normalizedSource);
  } catch (error) {
    const message = `WebView Android stability patch failed for ${label}: ${error.message}`;
    if (allowSkip) {
      console.warn(`[postinstall] ${message} - skipped via RTX5_ALLOW_WEBVIEW_PATCH_SKIP.`);
      return { ok: true, skipped: true };
    }
    console.error(`[postinstall] ERROR: ${message}`);
    return { ok: false, error: message };
  }
  if (patched === normalizedSource) {
    console.log(`[postinstall] WebView Android stability patch already applied: ${label}`);
    return { ok: true, changed: false };
  }
  fs.writeFileSync(absolutePath, eol === '\r\n' ? patched.replace(/\n/g, '\r\n') : patched);
  console.log(`[postinstall] Patched WebView Android stability (${label}) for ${MARKER}.`);
  return { ok: true, changed: true };
}

// Resolve the installed react-native-webview package root and patch all three targets.
function runMain() {
  const allowSkip = isSkipModeEnabled();
  let webViewRoot;
  try {
    webViewRoot = path.dirname(
      require.resolve('react-native-webview/package.json', { paths: [projectRoot] }),
    );
  } catch {
    webViewRoot = path.join(projectRoot, 'node_modules', 'react-native-webview');
  }
  const javaMain = path.join(
    webViewRoot,
    'android', 'src', 'main', 'java', 'com', 'reactnativecommunity', 'webview',
  );
  const targets = [
    [
      path.join(javaMain, 'RNCWebView.java'),
      'RNCWebView.java safe teardown + ScrollCapture exclusion',
      patchRncWebViewJava,
    ],
    [
      path.join(javaMain, 'RNCWebViewWrapper.kt'),
      'RNCWebViewWrapper.kt ScrollCapture exclusion',
      patchRncWebViewWrapperKt,
    ],
    [
      path.join(javaMain, 'RNCWebViewManagerImpl.kt'),
      'RNCWebViewManagerImpl.kt layer-type guard + detach order',
      patchRncWebViewManagerImplKt,
    ],
  ];

  const failures = [];
  for (const [targetPath, label, transform] of targets) {
    const result = patchFileOnce(targetPath, label, transform, { allowSkip });
    if (!result.ok) {
      failures.push(result.error);
    }
  }

  if (failures.length > 0) {
    console.error(
      `[postinstall] FATAL: ${failures.length} WebView Android stability patch target(s) failed to match. ` +
      `Refusing to succeed silently because missing ${MARKER} patches re-arm Android WebView crashes. ` +
      'Update scripts/patch-webview-android-stability.js for the installed react-native-webview version ' +
      '(or set RTX5_ALLOW_WEBVIEW_PATCH_SKIP=1 temporarily while auditing an upgrade).',
    );
    process.exit(1);
  }
}

if (require.main === module) {
  runMain();
}

module.exports = {
  MARKER,
  V2_MARKER,
  LEGACY_MARKER,
  patchRncWebViewJava,
  patchRncWebViewWrapperKt,
  patchRncWebViewManagerImplKt,
  patchFileOnce,
  isSkipModeEnabled,
};
