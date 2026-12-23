// =============================================================================
// FILE: src/utils/webviewAndroidStabilityFix.test.ts
//
// WHAT THIS FILE TESTS (in simple words):
//   Regression tests for the Android WebView crashes fixed by the
//   `RTX5-WEBVIEW-ANDROID-STABILITY-V3` postinstall patch on
//   react-native-webview@14.0.1 (ScrollCapture NPE on Android 12, GPU texture
//   teardown SIGSEGV, and HWUI RenderThread issues on Android 15):
//     1. `package.json` pins react-native-webview 14.0.1 and chains the
//        WebView Android stability postinstall patch.
//     2. `RNCWebView.java` gains the Android 12+ ScrollCapture exclusion
//        (ctor + wrapper), idempotent guarded teardown guards (fields),
//        defensive cleanup steps, a fullscreen hide before the Chrome
//        client is cleared, parent detach, about:blank load, and a
//        64ms-deferred single super.destroy() scheduled on a main-looper
//        Handler (never on the detached View, whose run queue would leak
//        it). Required imports are added exactly once (existing View
//        import is never duplicated).
//     3. `RNCWebViewManagerImpl.kt` skips redundant setLayerType() calls and,
//        in onDropViewInstance, detaches the WebView, runs teardown, and
//        only then clears the Chrome client (so onHideCustomView() runs).
//     4. Every transform is idempotent, upgrades a v1-patched file to v2,
//        is pure ASCII, throws on drifted upstream snippets, and dry-runs
//        against the installed files.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  patchRncWebViewJava,
  patchRncWebViewWrapperKt,
  patchRncWebViewManagerImplKt,
  isSkipModeEnabled,
} = require('../../scripts/patch-webview-android-stability.js') as {
  patchRncWebViewJava: (source: string) => string;
  patchRncWebViewWrapperKt: (source: string) => string;
  patchRncWebViewManagerImplKt: (source: string) => string;
  isSkipModeEnabled: (env?: Record<string, string | undefined>) => boolean;
};

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n');

const countOccurrences = (source: string, needle: string) => source.split(needle).length - 1;

// Exact snippets shipped in react-native-webview@14.0.1 (imports trimmed to
// the anchors the patch needs; the installed-file dry-run below covers the
// real files end to end).
const rncWebViewJavaBefore = `import android.net.Uri;
import android.view.MotionEvent;
import android.view.View;

public class RNCWebView {
    protected boolean nestedScrollEnabled = false;

    public RNCWebView(ThemedReactContext reactContext) {
        super(reactContext);
        mMessagingJSModule = ((ThemedReactContext) this.getContext()).getReactApplicationContext().getJSModule(RNCWebViewMessagingModule.class);
        progressChangedFilter = new ProgressChangedFilter();
    }

    protected void cleanupCallbacksAndDestroy() {
        setWebViewClient(null);
        destroy();
    }

    @Override
    public void destroy() {
        if (mWebChromeClient != null) {
            mWebChromeClient.onHideCustomView();
        }
        super.destroy();
    }
}`;

const rncWebViewWrapperKtBefore = `import android.content.Context
import android.graphics.Color
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout

class RNCWebViewWrapper(context: Context, webView: RNCWebView) : FrameLayout(context) {
  init {
    // We make the WebView as transparent on top of the container,
    // and let React Native sets background color for the container.
    webView.setBackgroundColor(Color.TRANSPARENT)
    addView(webView)
  }
}`;

const layerTypeBefore = `    fun setAndroidLayerType(viewWrapper: RNCWebViewWrapper, layerTypeString: String?) {
        val view = viewWrapper.webView
        val layerType = when (layerTypeString) {
            "hardware" -> View.LAYER_TYPE_HARDWARE
            "software" -> View.LAYER_TYPE_SOFTWARE
            else -> View.LAYER_TYPE_NONE
        }
        view.setLayerType(layerType, null)
    }`;

const dropViewBefore = `    fun onDropViewInstance(viewWrapper: RNCWebViewWrapper) {
        val webView = viewWrapper.webView
        webView.themedReactContext.removeLifecycleEventListener(webView)
        webView.cleanupCallbacksAndDestroy()
        webView.mWebChromeClient = null
    }`;

test('package.json pins react-native-webview 14.0.1 and chains the WebView stability postinstall patch', () => {
  const pkg = JSON.parse(readSource('package.json')) as {
    dependencies: Record<string, string>;
    scripts: Record<string, string>;
  };

  assert.equal(pkg.dependencies['react-native-webview'], '14.0.1');
  assert.match(pkg.scripts.postinstall, /node scripts\/patch-webview-android-stability\.js/);
  assert.ok(existsSync(resolve(process.cwd(), 'scripts/patch-webview-android-stability.js')));

  const scriptSource = readSource('scripts/patch-webview-android-stability.js');
  assert.match(scriptSource, /RTX5_ALLOW_WEBVIEW_PATCH_SKIP/);
  assert.match(scriptSource, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.match(scriptSource, /import android\.view\.Choreographer;/);
  assert.match(scriptSource, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 64L\)/);
  assert.match(scriptSource, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 96L\)/);
  assert.match(scriptSource, /performFinalSuperDestroy/);
  assert.doesNotMatch(scriptSource, /[^\x00-\x7F]/, 'patch script must stay pure ASCII');

  assert.equal(isSkipModeEnabled({ RTX5_ALLOW_WEBVIEW_PATCH_SKIP: '1' }), true);
  assert.equal(isSkipModeEnabled({ RTX5_ALLOW_WEBVIEW_PATCH_SKIP: 'true' }), true);
  assert.equal(isSkipModeEnabled({}), false);
  assert.equal(isSkipModeEnabled({ RTX5_ALLOW_WEBVIEW_PATCH_SKIP: '0' }), false);
});

test('RNCWebView.java patch excludes ScrollCapture, guards teardown, defers destroy once, and is idempotent', () => {
  const patched = patchRncWebViewJava(rncWebViewJavaBefore);

  // Imports: missing ones added, the pre-existing View import not duplicated.
  assert.equal(countOccurrences(patched, 'import android.os.Build;'), 1);
  assert.equal(countOccurrences(patched, 'import android.os.Handler;'), 1);
  assert.equal(countOccurrences(patched, 'import android.os.Looper;'), 1);
  assert.equal(countOccurrences(patched, 'import android.view.View;'), 1);
  assert.equal(countOccurrences(patched, 'import android.view.ViewGroup;'), 1);
  assert.equal(countOccurrences(patched, 'import android.view.ViewParent;'), 1);
  assert.equal(countOccurrences(patched, 'import android.view.Choreographer;'), 1);

  // Teardown guard fields.
  assert.match(patched, /private boolean mRtx5Destroyed = false;/);
  assert.match(patched, /private boolean mRtx5SuperDestroyed = false;/);

  // Constructor: Android 12+ ScrollCapture exclusion inside try/catch.
  assert.match(
    patched,
    /try \{\s*if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S\) \{\s*setScrollCaptureHint\(View\.SCROLL_CAPTURE_HINT_EXCLUDE \| View\.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS\);/,
  );

  // cleanupCallbacksAndDestroy: idempotent guard first, then every defensive
  // step, parent detach, about:blank, and the 64ms deferred destroy.
  assert.match(patched, /if \(mRtx5Destroyed\) \{\s*return;\s*\}/);
  assert.match(patched, /mRtx5Destroyed = true;/);
  for (const step of [
    'stopLoading()',
    'onPause()',
    'setWebViewClient(null)',
    'setWebChromeClient(null)',
    'setDownloadListener(null)',
    'setVisibility(View.GONE)',
  ]) {
    assert.ok(patched.includes(`try { ${step}; } catch (Throwable ignored) {}`), `missing defensive step: ${step}`);
  }
  assert.match(patched, /ViewParent parent = getParent\(\);/);
  assert.match(patched, /if \(parent instanceof ViewGroup\) \{\s*\(\(ViewGroup\) parent\)\.removeView\(this\);/);
  assert.match(patched, /loadUrl\("about:blank"\)/);
  assert.match(patched, /final Runnable destroyRunnable = new Runnable\(\) \{/);
  // The 64ms deferral MUST run on a main-looper Handler: after removeView
  // the view is detached, so View.postDelayed would only queue onto the
  // view run queue (run only if re-attached) and leak the WebView forever.
  assert.match(patched, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 64L\)/);
  assert.ok(!patched.includes('!postDelayed(destroyRunnable, 64L)'), 'must not postDelayed on the detached View');
  assert.doesNotMatch(patched, /(?<![\w.)])postDelayed\(destroyRunnable, 64L\)/, 'bare View.postDelayed must not be used');

  // cleanupCallbacksAndDestroy: a fullscreen custom view is hidden (and the
  // field nulled) BEFORE setWebChromeClient(null), so onHideCustomView()
  // still restores system UI instead of being skipped.
  const cleanupSegment = patched.slice(
    patched.indexOf('protected void cleanupCallbacksAndDestroy()'),
    patched.indexOf('public void destroy()'),
  );
  assert.match(cleanupSegment, /if \(mWebChromeClient != null\) \{\s*mWebChromeClient\.onHideCustomView\(\);\s*mWebChromeClient = null;\s*\}/);
  const cleanupHideIndex = cleanupSegment.indexOf('mWebChromeClient.onHideCustomView();');
  const cleanupNullIndex = cleanupSegment.indexOf('mWebChromeClient = null;');
  const cleanupClearIndex = cleanupSegment.indexOf('setWebChromeClient(null)');
  assert.ok(cleanupHideIndex >= 0 && cleanupClearIndex > cleanupHideIndex, 'onHideCustomView() must run before setWebChromeClient(null)');
  assert.ok(cleanupNullIndex > cleanupHideIndex && cleanupClearIndex > cleanupNullIndex, 'client field must be nulled before setWebChromeClient(null)');

  const detachIndex = patched.indexOf('removeView(this)');
  const blankIndex = patched.indexOf('loadUrl("about:blank")');
  const deferIndex = patched.indexOf('new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 64L)');
  assert.ok(detachIndex >= 0 && blankIndex > detachIndex, 'detach must run before about:blank');
  assert.ok(deferIndex > blankIndex, 'about:blank must run before the deferred destroy');

  // destroy(): single super.destroy() guard set before onHideCustomView.
  assert.match(patched, /if \(mRtx5SuperDestroyed\) \{\s*return;\s*\}/);
  assert.match(patched, /mRtx5SuperDestroyed = true;/);
  const guardIndex = patched.indexOf('mRtx5SuperDestroyed = true;');
  const hideIndex = patched.indexOf('mWebChromeClient.onHideCustomView();', guardIndex);
  const superIndex = patched.indexOf('super.destroy();', guardIndex);
  assert.ok(hideIndex > guardIndex, 'guard must be set before onHideCustomView()');
  assert.ok(superIndex > hideIndex, 'super.destroy() must run after onHideCustomView()');

  // V3: attach/detach pause-resume hooks (temporary detachment pauses
  // Chromium before HWUI tears down RenderNodes; re-attach resumes only
  // while teardown has not run).
  assert.match(
    patched,
    /protected void onDetachedFromWindow\(\) \{\s*super\.onDetachedFromWindow\(\);\s*try \{ onPause\(\); \} catch \(Throwable ignored\) \{\}/,
  );
  assert.match(
    patched,
    /protected void onAttachedToWindow\(\) \{\s*super\.onAttachedToWindow\(\);\s*if \(!mRtx5Destroyed && !mRtx5SuperDestroyed\) \{\s*try \{ onResume\(\); \} catch \(Throwable ignored\) \{\}/,
  );

  // V3: the deferred destroy waits for two Choreographer frames, then the
  // 64ms main-looper delay; Choreographer failure falls back to a direct
  // 96ms post. Exactly two postFrameCallback calls (outer + inner frame).
  assert.equal(countOccurrences(patched, 'postFrameCallback'), 2, 'destroy must wait for 2 Choreographer frames');
  assert.match(patched, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 96L\)/);
  assert.ok(
    patched.indexOf('postFrameCallback') < patched.indexOf('new Handler(Looper.getMainLooper()).postDelayed(destroyRunnable, 64L)'),
    'Choreographer frames must precede the 64ms deferral',
  );
  const runnableSegment = patched.slice(
    patched.indexOf('final Runnable destroyRunnable'),
    patched.indexOf('Choreographer.getInstance()'),
  );
  assert.match(runnableSegment, /performFinalSuperDestroy\(\);/, 'destroyRunnable must run the final-destroy helper');

  // V3: a direct destroy() before cleanup routes through the deferred
  // teardown; performFinalSuperDestroy() owns the single super.destroy().
  assert.match(
    patched,
    /public void destroy\(\) \{[\s\S]*?if \(!mRtx5Destroyed\) \{\s*cleanupCallbacksAndDestroy\(\);\s*return;\s*\}[\s\S]*?performFinalSuperDestroy\(\);[\s\S]*?\}\s*private void performFinalSuperDestroy\(\)/,
  );
  assert.equal(countOccurrences(patched, 'super.destroy();'), 1, 'super.destroy() must exist exactly once (in the helper)');

  assert.match(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.doesNotMatch(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/);
  assert.doesNotMatch(patched, /[^\x00-\x7F]/, 'patched Java must stay pure ASCII');
  assert.equal(patchRncWebViewJava(patched), patched, 'second run must be a no-op');
});

test('RNCWebViewWrapper.kt patch excludes ScrollCapture in init, keeps imports clean, and is idempotent', () => {
  const patched = patchRncWebViewWrapperKt(rncWebViewWrapperKtBefore);

  // Build import added once; the pre-existing View import is not duplicated.
  assert.equal(countOccurrences(patched, 'import android.os.Build'), 1);
  assert.equal(
    patched.split('\n').filter((line) => line === 'import android.view.View').length,
    1,
  );

  assert.match(
    patched,
    /try \{\s*if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S\) \{[\s\S]*?scrollCaptureHint = View\.SCROLL_CAPTURE_HINT_EXCLUDE or View\.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS[\s\S]*?\}\s*\} catch \(_: Throwable\) \{\}/,
  );
  assert.match(patched, /webView\.scrollCaptureHint = View\.SCROLL_CAPTURE_HINT_EXCLUDE or View\.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS/);

  assert.match(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.doesNotMatch(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/);
  assert.doesNotMatch(patched, /[^\x00-\x7F]/, 'patched Kotlin must stay pure ASCII');
  assert.equal(patchRncWebViewWrapperKt(patched), patched, 'second run must be a no-op');
});

test('RNCWebViewManagerImpl.kt patch guards redundant layer types, detaches, tears down, then clears client, and is idempotent', () => {
  const patched = patchRncWebViewManagerImplKt(`${layerTypeBefore}\n\n${dropViewBefore}`);

  // setAndroidLayerType: unchanged layer type returns before setLayerType.
  assert.match(patched, /if \(view\.layerType == layerType\) \{\s*return\s*\}/);
  const guardIndex = patched.indexOf('if (view.layerType == layerType)');
  const setIndex = patched.indexOf('view.setLayerType(layerType, null)');
  assert.ok(setIndex > guardIndex, 'layer-type guard must run before setLayerType()');

  // V3: "hardware" is clamped to LAYER_TYPE_NONE on Android (never
  // LAYER_TYPE_HARDWARE), while "software" keeps LAYER_TYPE_SOFTWARE.
  assert.match(patched, /"hardware" -> View\.LAYER_TYPE_NONE/);
  assert.match(patched, /"software" -> View\.LAYER_TYPE_SOFTWARE/);
  assert.doesNotMatch(patched, /"hardware" -> View\.LAYER_TYPE_HARDWARE/);

  // onDropViewInstance: detach, then teardown, and only then drop the Chrome
  // client reference, so cleanupCallbacksAndDestroy() can still run
  // onHideCustomView() for an active fullscreen custom view. (Clearing the
  // client first, as v1 did, skipped that callback.)
  const dropSegment = patched.slice(patched.indexOf('fun onDropViewInstance'));
  assert.match(dropSegment, /webView\.mWebChromeClient = null/);
  assert.match(dropSegment, /try \{ viewWrapper\.removeView\(webView\) \} catch \(_: Throwable\) \{\}/);
  const removeIndex = dropSegment.indexOf('viewWrapper.removeView(webView)');
  const cleanupIndex = dropSegment.indexOf('webView.cleanupCallbacksAndDestroy()');
  const clearIndex = dropSegment.indexOf('webView.mWebChromeClient = null');
  assert.ok(removeIndex >= 0 && cleanupIndex > removeIndex, 'detach must run before teardown');
  assert.ok(clearIndex > cleanupIndex, 'Chrome client must be cleared only after teardown');

  assert.match(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.doesNotMatch(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/);
  assert.doesNotMatch(patched, /[^\x00-\x7F]/, 'patched Kotlin must stay pure ASCII');
  assert.equal(patchRncWebViewManagerImplKt(patched), patched, 'second run must be a no-op');
});

// v1-patched snippets (legacy marker, bare View.postDelayed, Chrome client
// cleared before teardown). The v3 transforms must upgrade these in place
// instead of throwing, so a machine that already applied v1 needs no
// reinstall to pick up the fixes.
const rncWebViewJavaV1 = `import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;

public class RNCWebView {
    // RTX5-WEBVIEW-ANDROID-STABILITY: v1 teardown.

    protected void cleanupCallbacksAndDestroy() {
        try { setWebViewClient(null); } catch (Throwable ignored) {}
        try { setWebChromeClient(null); } catch (Throwable ignored) {}
        try {
            if (!postDelayed(destroyRunnable, 64L)) {
                destroy();
            }
        } catch (Throwable ignored) {
            destroy();
        }
    }
}`;

const rncWebViewWrapperKtV1 = `import android.os.Build

class RNCWebViewWrapper {
  init {
    // RTX5-WEBVIEW-ANDROID-STABILITY: v1 ScrollCapture exclusion.
    try {} catch (_: Throwable) {}
  }
}`;

const dropViewV1 = `    fun onDropViewInstance(viewWrapper: RNCWebViewWrapper) {
        val webView = viewWrapper.webView
        webView.themedReactContext.removeLifecycleEventListener(webView)
        // RTX5-WEBVIEW-ANDROID-STABILITY: clear the Chrome client and detach
        // the WebView from the wrapper BEFORE teardown, so no callback or
        // canvas draw can race cleanupCallbacksAndDestroy().
        webView.mWebChromeClient = null
        try { viewWrapper.removeView(webView) } catch (_: Throwable) {}
        webView.cleanupCallbacksAndDestroy()
    }`;

test('transforms upgrade v1-patched sources to v3 in place and stay idempotent', () => {
  const upgradedJava = patchRncWebViewJava(rncWebViewJavaV1);
  assert.equal(countOccurrences(upgradedJava, 'import android.os.Handler;'), 1);
  assert.equal(countOccurrences(upgradedJava, 'import android.os.Looper;'), 1);
  assert.equal(countOccurrences(upgradedJava, 'import android.view.Choreographer;'), 1);
  assert.match(upgradedJava, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 64L\)/);
  assert.match(upgradedJava, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 96L\)/);
  assert.doesNotMatch(upgradedJava, /(?<![\w.)])postDelayed\(destroyRunnable, 64L\)/, 'bare View.postDelayed must be upgraded away');
  const upgradedCleanup = upgradedJava.slice(upgradedJava.indexOf('protected void cleanupCallbacksAndDestroy'));
  assert.ok(
    upgradedCleanup.indexOf('mWebChromeClient.onHideCustomView();') >= 0 &&
      upgradedCleanup.indexOf('mWebChromeClient.onHideCustomView();') < upgradedCleanup.indexOf('setWebChromeClient(null)'),
    'upgrade must hide fullscreen before setWebChromeClient(null)',
  );
  // V3 additions must land on the abbreviated v1 shape too: guard fields,
  // attach/detach hooks, deferred Choreographer destroy, routed destroy().
  assert.match(upgradedJava, /private boolean mRtx5Destroyed = false;/);
  assert.match(upgradedJava, /private boolean mRtx5SuperDestroyed = false;/);
  assert.match(upgradedJava, /protected void onDetachedFromWindow\(\)/);
  assert.match(upgradedJava, /protected void onAttachedToWindow\(\)/);
  assert.match(upgradedJava, /private void performFinalSuperDestroy\(\)/);
  assert.match(upgradedJava, /if \(!mRtx5Destroyed\) \{\s*cleanupCallbacksAndDestroy\(\);/);
  assert.equal(countOccurrences(upgradedJava, 'postFrameCallback'), 2);
  assert.doesNotMatch(upgradedJava, /RTX5-WEBVIEW-ANDROID-STABILITY(?!-V3)/, 'no bare v1 marker may remain');
  assert.doesNotMatch(upgradedJava, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/, 'no v2 marker may remain');
  assert.match(upgradedJava, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.equal(patchRncWebViewJava(upgradedJava), upgradedJava, 'upgraded Java must be idempotent');

  const upgradedWrapper = patchRncWebViewWrapperKt(rncWebViewWrapperKtV1);
  assert.match(upgradedWrapper, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.doesNotMatch(upgradedWrapper, /RTX5-WEBVIEW-ANDROID-STABILITY(?!-V3)/);
  assert.doesNotMatch(upgradedWrapper, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/);
  assert.equal(patchRncWebViewWrapperKt(upgradedWrapper), upgradedWrapper, 'upgraded wrapper must be idempotent');

  const upgradedManager = patchRncWebViewManagerImplKt(dropViewV1);
  assert.doesNotMatch(upgradedManager, /RTX5-WEBVIEW-ANDROID-STABILITY(?!-V3)/);
  assert.doesNotMatch(upgradedManager, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/);
  const upgradedDrop = upgradedManager.slice(upgradedManager.indexOf('fun onDropViewInstance'));
  assert.ok(
    upgradedDrop.indexOf('viewWrapper.removeView(webView)') < upgradedDrop.indexOf('webView.cleanupCallbacksAndDestroy()') &&
      upgradedDrop.indexOf('webView.cleanupCallbacksAndDestroy()') < upgradedDrop.indexOf('webView.mWebChromeClient = null'),
    'upgrade must detach, tear down, then clear the Chrome client',
  );
  assert.equal(patchRncWebViewManagerImplKt(upgradedManager), upgradedManager, 'upgraded manager must be idempotent');
});

// v2-patched snippets (deferred 64ms destroy calling destroy() directly,
// "hardware" still mapping to LAYER_TYPE_HARDWARE). The v3 transforms must
// upgrade these in place instead of throwing, so a machine that already
// applied v2 needs no reinstall to pick up the fixes.
const rncWebViewJavaV2 = `import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;

public class RNCWebView {
    protected boolean nestedScrollEnabled = false;
    // RTX5-WEBVIEW-ANDROID-STABILITY-V2: idempotent teardown guards (see
    // cleanupCallbacksAndDestroy() and destroy() below).
    private boolean mRtx5Destroyed = false;
    private boolean mRtx5SuperDestroyed = false;

    protected void cleanupCallbacksAndDestroy() {
        if (mRtx5Destroyed) {
            return;
        }
        mRtx5Destroyed = true;
        try { setWebChromeClient(null); } catch (Throwable ignored) {}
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
    }
}`;

const rncWebViewWrapperKtV2 = `import android.os.Build
import android.view.View

class RNCWebViewWrapper {
  init {
    // RTX5-WEBVIEW-ANDROID-STABILITY-V2: Android 12+ ScrollCapture must never
    // traverse Chromium WebViews.
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        webView.scrollCaptureHint = View.SCROLL_CAPTURE_HINT_EXCLUDE or View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS
      }
    } catch (_: Throwable) {}
  }
}`;

const layerTypeV2 = `    fun setAndroidLayerType(viewWrapper: RNCWebViewWrapper, layerTypeString: String?) {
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

const dropViewV2 = `    fun onDropViewInstance(viewWrapper: RNCWebViewWrapper) {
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

test('transforms upgrade v2-patched sources to v3 in place and stay idempotent', () => {
  const upgradedJava = patchRncWebViewJava(rncWebViewJavaV2);
  assert.equal(countOccurrences(upgradedJava, 'import android.view.Choreographer;'), 1);
  assert.equal(countOccurrences(upgradedJava, 'postFrameCallback'), 2, 'v2->v3 must wait for 2 Choreographer frames');
  assert.match(upgradedJava, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 64L\)/);
  assert.match(upgradedJava, /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 96L\)/);
  assert.match(upgradedJava, /protected void onDetachedFromWindow\(\) \{\s*super\.onDetachedFromWindow\(\);\s*try \{ onPause\(\); \} catch \(Throwable ignored\) \{\}/);
  assert.match(upgradedJava, /protected void onAttachedToWindow\(\) \{\s*super\.onAttachedToWindow\(\);\s*if \(!mRtx5Destroyed && !mRtx5SuperDestroyed\) \{\s*try \{ onResume\(\); \} catch \(Throwable ignored\) \{\}/);
  assert.match(upgradedJava, /public void destroy\(\) \{[\s\S]*?if \(!mRtx5Destroyed\) \{\s*cleanupCallbacksAndDestroy\(\);\s*return;\s*\}/);
  assert.match(upgradedJava, /private void performFinalSuperDestroy\(\)/);
  assert.equal(countOccurrences(upgradedJava, 'super.destroy();'), 1, 'super.destroy() must exist exactly once after upgrade');
  assert.doesNotMatch(upgradedJava, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/, 'no v2 marker may remain');
  assert.doesNotMatch(upgradedJava, /RTX5-WEBVIEW-ANDROID-STABILITY(?!-V3)/, 'no bare v1 marker may remain');
  assert.match(upgradedJava, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.equal(patchRncWebViewJava(upgradedJava), upgradedJava, 'upgraded Java must be idempotent');

  const upgradedWrapper = patchRncWebViewWrapperKt(rncWebViewWrapperKtV2);
  assert.match(upgradedWrapper, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.doesNotMatch(upgradedWrapper, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/);
  assert.match(upgradedWrapper, /webView\.scrollCaptureHint = View\.SCROLL_CAPTURE_HINT_EXCLUDE or View\.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS/);
  assert.equal(patchRncWebViewWrapperKt(upgradedWrapper), upgradedWrapper, 'upgraded wrapper must be idempotent');

  const upgradedManager = patchRncWebViewManagerImplKt(`${layerTypeV2}\n\n${dropViewV2}`);
  assert.match(upgradedManager, /"hardware" -> View\.LAYER_TYPE_NONE/);
  assert.match(upgradedManager, /"software" -> View\.LAYER_TYPE_SOFTWARE/);
  assert.doesNotMatch(upgradedManager, /"hardware" -> View\.LAYER_TYPE_HARDWARE/);
  assert.match(upgradedManager, /if \(view\.layerType == layerType\) \{\s*return\s*\}/, 'dedup guard must survive the clamp');
  const upgradedDrop = upgradedManager.slice(upgradedManager.indexOf('fun onDropViewInstance'));
  assert.ok(
    upgradedDrop.indexOf('viewWrapper.removeView(webView)') < upgradedDrop.indexOf('webView.cleanupCallbacksAndDestroy()') &&
      upgradedDrop.indexOf('webView.cleanupCallbacksAndDestroy()') < upgradedDrop.indexOf('webView.mWebChromeClient = null'),
    'upgrade must keep detach -> teardown -> clear order',
  );
  assert.doesNotMatch(upgradedManager, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/);
  assert.match(upgradedManager, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/);
  assert.equal(patchRncWebViewManagerImplKt(upgradedManager), upgradedManager, 'upgraded manager must be idempotent');
});

test('WebView stability transforms throw on unexpected upstream snippets instead of guessing', () => {
  assert.throws(() => patchRncWebViewJava('class RNCWebView {}'), /changed/);
  assert.throws(() => patchRncWebViewWrapperKt('class RNCWebViewWrapper {}'), /changed/);
  assert.throws(() => patchRncWebViewManagerImplKt('class RNCWebViewManagerImpl {}'), /snippet changed/);
});

test('WebView stability patch dry-runs against the installed react-native-webview 14.0.1 files without mutating them', () => {
  const javaMain = resolve(
    process.cwd(),
    'node_modules/react-native-webview/android/src/main/java/com/reactnativecommunity/webview',
  );
  const targets: Array<{ label: string; path: string; patch: (s: string) => string; mustMatch: RegExp[] }> = [
    {
      label: 'RNCWebView.java',
      path: join(javaMain, 'RNCWebView.java'),
      patch: patchRncWebViewJava,
      mustMatch: [
        /setScrollCaptureHint\(View\.SCROLL_CAPTURE_HINT_EXCLUDE \| View\.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS\)/,
        /private boolean mRtx5Destroyed = false;/,
        /import android\.view\.Choreographer;/,
        /protected void onDetachedFromWindow\(\)/,
        /protected void onAttachedToWindow\(\)/,
        /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 64L\)/,
        /new Handler\(Looper\.getMainLooper\(\)\)\.postDelayed\(destroyRunnable, 96L\)/,
        /private void performFinalSuperDestroy\(\)/,
        /mWebChromeClient\.onHideCustomView\(\);/,
        /mRtx5SuperDestroyed = true;/,
      ],
    },
    {
      label: 'RNCWebViewWrapper.kt',
      path: join(javaMain, 'RNCWebViewWrapper.kt'),
      patch: patchRncWebViewWrapperKt,
      mustMatch: [
        /scrollCaptureHint = View\.SCROLL_CAPTURE_HINT_EXCLUDE or View\.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS/,
        /Build\.VERSION_CODES\.S/,
      ],
    },
    {
      label: 'RNCWebViewManagerImpl.kt',
      path: join(javaMain, 'RNCWebViewManagerImpl.kt'),
      patch: patchRncWebViewManagerImplKt,
      mustMatch: [
        /if \(view\.layerType == layerType\)/,
        /"hardware" -> View\.LAYER_TYPE_NONE/,
        /"software" -> View\.LAYER_TYPE_SOFTWARE/,
        /try \{ viewWrapper\.removeView\(webView\) \} catch \(_: Throwable\) \{\}/,
        /webView\.cleanupCallbacksAndDestroy\(\)\s*webView\.mWebChromeClient = null/,
      ],
    },
  ];

  for (const target of targets) {
    if (!existsSync(target.path)) continue;
    const original = readFileSync(target.path, 'utf8').replace(/\r\n/g, '\n');
    const patched = target.patch(original);
    assert.match(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V3/, `${target.label} patched output must carry the marker`);
    assert.doesNotMatch(patched, /RTX5-WEBVIEW-ANDROID-STABILITY-V2/, `${target.label} patched output must not keep the v2 marker`);
    assert.doesNotMatch(patched, /"hardware" -> View\.LAYER_TYPE_HARDWARE/, `${target.label} must never re-arm LAYER_TYPE_HARDWARE`);
    for (const mustMatch of target.mustMatch) {
      assert.match(patched, mustMatch, `${target.label} patched output must contain the fix`);
    }
    assert.doesNotMatch(patched, /[^\x00-\x7F]/, `${target.label} patched output must stay pure ASCII`);
    assert.equal(target.patch(patched), patched, `${target.label} patch must be idempotent`);
  }
});
