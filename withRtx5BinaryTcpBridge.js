const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  withAndroidManifest,
  withAppDelegate,
  withDangerousMod,
  withMainActivity,
  withMainApplication,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const BRIDGE_MARKER = 'rtx5-binary-tcp-bridge';
const BRIDGE_ANDROID_V2_MARKER = 'rtx5-binary-tcp-bridge-v2';
const BRIDGE_ANDROID_V3_MARKER = 'rtx5-binary-tcp-bridge-v3';
const BRIDGE_ANDROID_V4_MARKER = 'rtx5-binary-tcp-bridge-v4';
const DEVICE_AUDIO_PACKAGE_MARKER = 'Rtx5DeviceAudioPackage()';
const WEBVIEW_LIFECYCLE_MARKER = 'rtx5-webview-lifecycle';

const ANDROID_DEVICE_AUDIO_MODULE_KT = `package com.rtx5.app

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap

class Rtx5DeviceAudioModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var receiverRegistered = false
  private val audioStateReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      emitCurrentAudioState()
    }
  }

  override fun getName(): String = "Rtx5DeviceAudio"

  override fun initialize() {
    super.initialize()
    registerAudioReceivers()
  }

  override fun invalidate() {
    unregisterAudioReceivers()
    super.invalidate()
  }

  private fun registerAudioReceivers() {
    if (receiverRegistered) return
    try {
      val filter = IntentFilter().apply {
        addAction(AudioManager.RINGER_MODE_CHANGED_ACTION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          addAction(NotificationManager.ACTION_INTERRUPTION_FILTER_CHANGED)
        }
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        reactContext.registerReceiver(audioStateReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("DEPRECATION")
        reactContext.registerReceiver(audioStateReceiver, filter)
      }
      receiverRegistered = true
    } catch (_: Throwable) {
      receiverRegistered = false
    }
  }

  private fun unregisterAudioReceivers() {
    if (!receiverRegistered) return
    try {
      reactContext.unregisterReceiver(audioStateReceiver)
    } catch (_: Throwable) {
    } finally {
      receiverRegistered = false
    }
  }

  private fun readAudioState(): WritableMap {
    val map = Arguments.createMap()
    val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val ringerMode = audioManager?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL
    val ringVolume = try {
      audioManager?.getStreamVolume(AudioManager.STREAM_RING) ?: 1
    } catch (_: Throwable) {
      1
    }
    val mediaVolume = try {
      audioManager?.getStreamVolume(AudioManager.STREAM_MUSIC) ?: 1
    } catch (_: Throwable) {
      1
    }
    val dndSilenced = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      try {
        val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val filter = nm?.currentInterruptionFilter ?: NotificationManager.INTERRUPTION_FILTER_ALL
        filter == NotificationManager.INTERRUPTION_FILTER_NONE ||
          filter == NotificationManager.INTERRUPTION_FILTER_ALARMS
      } catch (_: Throwable) {
        false
      }
    } else {
      false
    }

    val silent = ringerMode != AudioManager.RINGER_MODE_NORMAL ||
      ringVolume <= 0 ||
      mediaVolume <= 0 ||
      dndSilenced

    val ringerLabel = when (ringerMode) {
      AudioManager.RINGER_MODE_SILENT -> "silent"
      AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
      else -> "normal"
    }

    map.putBoolean("silent", silent)
    map.putString("ringerMode", ringerLabel)
    map.putBoolean("dndSilenced", dndSilenced)
    map.putInt("ringVolume", ringVolume)
    map.putInt("mediaVolume", mediaVolume)
    return map
  }

  private fun emitCurrentAudioState() {
    try {
      if (reactContext.hasActiveReactInstance()) {
        reactContext.emitDeviceEvent("rtx5DeviceSilentChanged", readAudioState())
      }
    } catch (_: Throwable) {
    }
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun isDeviceSilentSync(): Boolean {
    return try {
      readAudioState().getBoolean("silent")
    } catch (_: Throwable) {
      false
    }
  }

  @ReactMethod
  fun getAudioState(promise: Promise) {
    try {
      promise.resolve(readAudioState())
    } catch (err: Throwable) {
      promise.reject("RTX5_DEVICE_AUDIO_ERR", err)
    }
  }
}
`;

const ANDROID_DEVICE_AUDIO_PACKAGE_KT = `package com.rtx5.app

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class Rtx5DeviceAudioPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(Rtx5DeviceAudioModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

function withBridgeManifestAttributes(config) {
  return withAndroidManifest(config, async modConfig => {
    const manifest = modConfig.modResults.manifest;
    manifest.$ = manifest.$ || {};
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const hasActivityRecognitionRemoval = manifest['uses-permission'].some(
      p => p?.$?.['android:name'] === 'android.permission.ACTIVITY_RECOGNITION' && p?.$?.['tools:node'] === 'remove',
    );
    if (!hasActivityRecognitionRemoval) {
      manifest['uses-permission'] = manifest['uses-permission'].filter(
        p => p?.$?.['android:name'] !== 'android.permission.ACTIVITY_RECOGNITION',
      );
      manifest['uses-permission'].unshift({
        $: {
          'android:name': 'android.permission.ACTIVITY_RECOGNITION',
          'tools:node': 'remove',
        },
      });
    }
    // Keep SYSTEM_ALERT_WINDOW strictly in src/debug/AndroidManifest.xml so release
    // Play Store builds do not request overlay permission.
    manifest['uses-permission'] = manifest['uses-permission'].filter(
      p => p?.$?.['android:name'] !== 'android.permission.SYSTEM_ALERT_WINDOW',
    );
    const hasAccessNetworkState = manifest['uses-permission'].some(
      p => p?.$?.['android:name'] === 'android.permission.ACCESS_NETWORK_STATE',
    );
    if (!hasAccessNetworkState) {
      manifest['uses-permission'].push({
        $: {
          'android:name': 'android.permission.ACCESS_NETWORK_STATE',
        },
      });
    }
    const mainApplication = manifest.application?.[0];
    if (mainApplication) {
      mainApplication.$ = mainApplication.$ || {};
      mainApplication.$['android:extractNativeLibs'] = 'false';
      mainApplication.$['android:usesCleartextTraffic'] = 'true';
    }
    return modConfig;
  });
}

function getNewestGoSourceMtimeMs(dir) {
  let newest = 0;
  if (!fs.existsSync(dir)) return newest;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && (entry.name.endsWith('.go') || entry.name === 'go.mod' || entry.name === 'go.sum')) {
        try {
          const mtime = fs.statSync(fullPath).mtimeMs;
          if (mtime > newest) newest = mtime;
        } catch { }
      }
    }
  }
  return newest;
}

function findAndroidNdkPrebuiltBinDir() {
  const candidates = [];
  if (process.env.ANDROID_NDK_HOME) candidates.push(process.env.ANDROID_NDK_HOME);
  if (process.env.ANDROID_NDK_ROOT) candidates.push(process.env.ANDROID_NDK_ROOT);
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (sdkRoot) {
    const ndkParent = path.join(sdkRoot, 'ndk');
    if (fs.existsSync(ndkParent)) {
      try {
        const versions = fs.readdirSync(ndkParent).sort().reverse();
        for (const ver of versions) {
          candidates.push(path.join(ndkParent, ver));
        }
      } catch { }
    }
  }
  const hostTag = process.platform === 'darwin' ? 'darwin-x86_64' : process.platform === 'win32' ? 'windows-x86_64' : 'linux-x86_64';
  for (const ndkRoot of candidates) {
    const binDir = path.join(ndkRoot, 'toolchains', 'llvm', 'prebuilt', hostTag, 'bin');
    if (fs.existsSync(binDir)) {
      return binDir;
    }
  }
  return null;
}

function maybeBuildAndroidGoBridgeLibs(projectRoot, srcRoot, dstRoot) {
  const bridgeRoot = path.join(projectRoot, 'native', 'rtx5-mobile-bridge');
  const bridgeSrc = path.join(bridgeRoot, 'desktop-clients');
  if (!fs.existsSync(bridgeSrc)) return false;

  const abis = [
    { abi: 'arm64-v8a', goarch: 'arm64', goarm: '', clang: 'aarch64-linux-android24-clang' },
    { abi: 'armeabi-v7a', goarch: 'arm', goarm: '7', clang: 'armv7a-linux-androideabi24-clang' },
    { abi: 'x86_64', goarch: 'amd64', goarm: '', clang: 'x86_64-linux-android24-clang' },
    { abi: 'x86', goarch: '386', goarm: '', clang: 'i686-linux-android24-clang' },
  ];

  const newestGoMtime = getNewestGoSourceMtimeMs(bridgeRoot);
  const needsRebuild = abis.some(({ abi }) => {
    const prebuilt = path.join(srcRoot, abi, 'librtx5tcp.so');
    if (!fs.existsSync(prebuilt)) return true;
    try {
      return newestGoMtime > fs.statSync(prebuilt).mtimeMs;
    } catch {
      return true;
    }
  });
  if (!needsRebuild) {
    return false;
  }

  // On EAS / Linux / macOS with Android NDK available, auto-compile fresh librtx5tcp.so
  // from native/rtx5-mobile-bridge (matching iOS build-ios-bridge.sh) so Android builds
  // always ship the latest Go bridge memory limits and JNI hooks.
  const ndkBinDir = findAndroidNdkPrebuiltBinDir();
  if (!ndkBinDir || process.platform === 'win32') {
    if (process.env.EAS_BUILD && process.platform !== 'win32') {
      throw new Error(
        '[RTX5TCP] Go bridge sources are newer than native/jniLibs/*/librtx5tcp.so and no Android NDK toolchain was found on EAS; refusing to ship stale prebuilt .so files.',
      );
    }
    console.warn('[RTX5TCP] Go bridge sources are newer than native/jniLibs/*/librtx5tcp.so; skipping local Windows/no-NDK auto-compile and using existing prebuilt .so files.');
    return false;
  }

  try {
    let goPathEnv = `/tmp/rtx5-go/go/bin:/opt/homebrew/bin:/usr/local/go/bin:/usr/local/bin:${process.env.PATH || ''}`;
    let hasCompatibleGo = false;
    try {
      const goVer = execFileSync('go', ['version'], { env: { ...process.env, PATH: goPathEnv }, encoding: 'utf8' });
      if (/go1\.(25|26|27|28)/.test(goVer)) {
        hasCompatibleGo = true;
      }
    } catch { }

    if (!hasCompatibleGo) {
      const goOs = process.platform === 'darwin' ? 'darwin' : 'linux';
      const goArch = process.arch === 'arm64' ? 'arm64' : 'amd64';
      console.log(`[RTX5TCP] Downloading Go 1.27.4 for ${goOs}-${goArch} to compile Android librtx5tcp.so...`);
      execFileSync('bash', [
        '-euo',
        'pipefail',
        '-c',
        `rm -rf /tmp/rtx5-go && mkdir -p /tmp/rtx5-go && curl -fsSL "https://go.dev/dl/go1.27.4.${goOs}-${goArch}.tar.gz" | tar -xz -C /tmp/rtx5-go`,
      ], { stdio: 'inherit' });
      goPathEnv = `/tmp/rtx5-go/go/bin:${goPathEnv}`;
    }

    for (const target of abis) {
      const ccPath = path.join(ndkBinDir, target.clang);
      if (!fs.existsSync(ccPath)) {
        throw new Error(`Missing NDK compiler: ${ccPath}`);
      }
      const outDir = path.join(dstRoot, target.abi);
      fs.mkdirSync(outDir, { recursive: true });
      const outFile = path.join(outDir, 'librtx5tcp.so');
      console.log(`[RTX5TCP] Compiling Android librtx5tcp.so (${target.abi})...`);
      const buildEnv = {
        ...process.env,
        PATH: goPathEnv,
        CGO_ENABLED: '1',
        GOOS: 'android',
        GOARCH: target.goarch,
        CC: ccPath,
      };
      if (target.goarm) {
        buildEnv.GOARM = target.goarm;
      } else {
        delete buildEnv.GOARM;
      }
      execFileSync(
        'go',
        ['build', '-mod=vendor', '-buildmode=c-shared', '-trimpath', '-ldflags=-s -w', '-o', outFile, './cmd/rtx5-mobile-bridge'],
        { cwd: bridgeSrc, env: buildEnv, stdio: 'inherit' },
      );
      try {
        fs.chmodSync(outFile, 0o755);
      } catch { }
    }
    console.log('[RTX5TCP] Built all 4 Android librtx5tcp.so binaries from updated Go sources.');
    return true;
  } catch (err) {
    if (process.env.CI || process.env.EAS_BUILD) {
      throw new Error(
        `[RTX5TCP] Android Go bridge compilation failed in CI/EAS; refusing to ship stale prebuilt native/jniLibs/*/librtx5tcp.so: ${err?.message || err}`,
      );
    }
    console.warn('[RTX5TCP] Android Go auto-compile failed; falling back to prebuilt native/jniLibs/*/librtx5tcp.so:', err?.message || err);
    return false;
  }
}

function withBridgeJniLibsCopy(config) {
  return withDangerousMod(config, [
    'android',
    async modConfig => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const platformProjectRoot = modConfig.modRequest.platformProjectRoot;
      const srcRoot = path.join(projectRoot, 'native', 'jniLibs');
      const dstRoot = path.join(platformProjectRoot, 'app', 'src', 'main', 'jniLibs');

      const builtFromSource = maybeBuildAndroidGoBridgeLibs(projectRoot, srcRoot, dstRoot);
      if (!builtFromSource) {
        for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86']) {
          const srcFile = path.join(srcRoot, abi, 'librtx5tcp.so');
          const dstDir = path.join(dstRoot, abi);
          const dstFile = path.join(dstDir, 'librtx5tcp.so');
          if (fs.existsSync(srcFile)) {
            fs.mkdirSync(dstDir, { recursive: true });
            fs.copyFileSync(srcFile, dstFile);
            try {
              fs.chmodSync(dstFile, 0o755);
            } catch { }
          }
        }
      }

      const wrapperPropsPath = path.join(platformProjectRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
      if (fs.existsSync(wrapperPropsPath)) {
        const wrapperProps = fs.readFileSync(wrapperPropsPath, 'utf8').replace(/networkTimeout=\d+/g, 'networkTimeout=60000');
        fs.writeFileSync(wrapperPropsPath, wrapperProps, 'utf8');
      }

      const gradlePropsPath = path.join(platformProjectRoot, 'gradle.properties');
      if (fs.existsSync(gradlePropsPath)) {
        const gradleProps = fs
          .readFileSync(gradlePropsPath, 'utf8')
          .replace(/reactNativeArchitectures=.*/g, 'reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64')
          .replace(/expo\.useLegacyPackaging=.*/g, 'expo.useLegacyPackaging=false')
          .replace(/org\.gradle\.jvmargs=.*/g, 'org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m -Djava.net.preferIPv4Stack=true');
        fs.writeFileSync(gradlePropsPath, gradleProps, 'utf8');
      }

      const kotlinPkgDir = path.join(platformProjectRoot, 'app', 'src', 'main', 'java', 'com', 'rtx5', 'app');
      fs.mkdirSync(kotlinPkgDir, { recursive: true });
      fs.writeFileSync(path.join(kotlinPkgDir, 'Rtx5DeviceAudioModule.kt'), ANDROID_DEVICE_AUDIO_MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(kotlinPkgDir, 'Rtx5DeviceAudioPackage.kt'), ANDROID_DEVICE_AUDIO_PACKAGE_KT, 'utf8');

      return modConfig;
    },
  ]);
}

function withBridgeMainApplicationLauncher(config) {
  return withMainApplication(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes(DEVICE_AUDIO_PACKAGE_MARKER)) {
      contents = contents.replace(
        /(PackageList\(this\)\.packages\.apply\s*\{)/,
        `$1\n          add(${DEVICE_AUDIO_PACKAGE_MARKER})`,
      );
    }
    if (contents.includes(BRIDGE_ANDROID_V4_MARKER)) {
      modConfig.modResults.contents = contents;
      return modConfig;
    }

    if (
      contents.includes(BRIDGE_ANDROID_V3_MARKER) ||
      contents.includes(BRIDGE_ANDROID_V2_MARKER) ||
      contents.includes(BRIDGE_MARKER) ||
      contents.includes('rtx5-okhttp-concurrency')
    ) {
      // Upgrade stale v1/v2/v3 MainApplication.kt files in-place during incremental
      // `expo prebuild` by stripping legacy call sites and injected helper methods first.
      contents = contents.replace(
        /^[ \t]*(?:configureRtx5OkHttpDispatcher|startRtx5BinaryTcpBridge|registerRtx5BridgeLifecycleCallbacks|registerRtx5NetworkCallback)\(\)[ \t]*\r?\n/gm,
        '',
      );
      const legacyStart = contents.search(/[ \t]*private external fun nativeStartRtx5Bridge\(/);
      const legacyLastBrace = contents.lastIndexOf('}');
      if (legacyStart !== -1 && legacyLastBrace > legacyStart) {
        contents = contents.slice(0, legacyStart).replace(/\s+$/, '\n') + '\n}\n';
      }
    }

    const helperMethod = `
  private external fun nativeStartRtx5Bridge(dataDir: String)
  private external fun nativeEnsureRtx5BridgeActive(dataDir: String): Boolean
  private external fun nativeSuspendRtx5Bridge()
  private external fun nativeTrimRtx5BridgeMemory()
  private external fun nativeNotifyRtx5NetworkChanged()

  private val rtx5LifecycleExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
  @Volatile private var rtx5HasStartedActivity = false
  @Volatile private var rtx5StartedActivities = 0
  @Volatile private var rtx5WasBackgrounded = false
  @Volatile private var lastAndroidNetworkHandle = -1L
  @Volatile private var lastAndroidNetworkChangeAtMs = 0L
  @Volatile private var rtx5SharedOkHttpClient: okhttp3.OkHttpClient? = null
  private val rtx5OkHttpLock = Any()

  private fun startRtx5BinaryTcpBridge() {
    // ${BRIDGE_ANDROID_V4_MARKER}
    // Load librtx5tcp.so and launch its in-process loopback listener off the
    // Android Main UI Thread so Application.onCreate() never stalls cold start
    // (legacy v1/v2 builds blocked the main thread up to 1,200ms).
    // nativeStartRtx5Bridge() binds 127.0.0.1:18404 asynchronously on a Go
    // goroutine, so return immediately without a 1,200ms socket polling loop.
    val bridgeDataDir = filesDir.absolutePath
    rtx5LifecycleExecutor.execute {
      try {
        System.loadLibrary("rtx5tcp")
        try {
          nativeStartRtx5Bridge(bridgeDataDir)
        } catch (jniErr: Throwable) {
          android.util.Log.w("RTX5TCP", "nativeStartRtx5Bridge JNI call fallback to JNI_OnLoad", jniErr)
        }
        android.util.Log.i("RTX5TCP", "librtx5tcp.so started in-process on background executor")
        return@execute
      } catch (outer: Throwable) {
        android.util.Log.e("RTX5TCP", "startRtx5BinaryTcpBridge fatal error", outer)
      }
    }
  }

  private fun registerRtx5BridgeLifecycleCallbacks() {
    registerActivityLifecycleCallbacks(object : android.app.Application.ActivityLifecycleCallbacks {
      override fun onActivityCreated(activity: android.app.Activity, savedInstanceState: android.os.Bundle?) {}
      override fun onActivityStarted(activity: android.app.Activity) {
        rtx5HasStartedActivity = true
        val resumedFromBackground = rtx5StartedActivities == 0 && rtx5WasBackgrounded
        rtx5StartedActivities += 1
        if (resumedFromBackground) {
          rtx5WasBackgrounded = false
          rtx5LifecycleExecutor.execute {
            try {
              nativeEnsureRtx5BridgeActive(filesDir.absolutePath)
            } catch (_: UnsatisfiedLinkError) {
              // Older prebuilt librtx5tcp.so without resume hook.
            } catch (_: Throwable) {
            }
          }
        }
      }
      override fun onActivityResumed(activity: android.app.Activity) {}
      override fun onActivityPaused(activity: android.app.Activity) {}
      override fun onActivityStopped(activity: android.app.Activity) {
        rtx5StartedActivities = kotlin.math.max(0, rtx5StartedActivities - 1)
        if (rtx5StartedActivities == 0 && !activity.isChangingConfigurations) {
          rtx5WasBackgrounded = true
          rtx5LifecycleExecutor.execute {
            try {
              nativeSuspendRtx5Bridge()
            } catch (_: UnsatisfiedLinkError) {
              // Older prebuilt librtx5tcp.so without suspend hook.
            } catch (_: Throwable) {
            }
          }
        }
      }
      override fun onActivitySaveInstanceState(activity: android.app.Activity, outState: android.os.Bundle) {}
      override fun onActivityDestroyed(activity: android.app.Activity) {}
    })
    registerRtx5NetworkCallback()
  }

  private fun registerRtx5NetworkCallback() {
    if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.N) {
      return
    }
    try {
      val cm = getSystemService(android.content.Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return
      cm.registerDefaultNetworkCallback(object : android.net.ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: android.net.Network) {
          val handle = try {
            network.networkHandle
          } catch (_: Throwable) {
            network.hashCode().toLong()
          }
          val prev = lastAndroidNetworkHandle
          lastAndroidNetworkHandle = handle
          if (prev == -1L || prev == handle) {
            return
          }
          if (rtx5StartedActivities <= 0) {
            return
          }
          val nowMs = android.os.SystemClock.elapsedRealtime()
          if (nowMs - lastAndroidNetworkChangeAtMs < 1_000L) {
            return
          }
          lastAndroidNetworkChangeAtMs = nowMs
          rtx5LifecycleExecutor.execute {
            try {
              nativeNotifyRtx5NetworkChanged()
            } catch (_: UnsatisfiedLinkError) {
              // Older prebuilt librtx5tcp.so without network-change hook.
            } catch (_: Throwable) {
            }
          }
        }
      })
    } catch (err: Throwable) {
      android.util.Log.w("RTX5TCP", "Failed to register ConnectivityManager default network callback", err)
    }
  }

  private fun emitJsMemoryWarning() {
    if (!rtx5HasStartedActivity) return
    try {
      val reactContext = reactHost.currentReactContext ?: return
      if (reactContext.hasActiveReactInstance()) {
        reactContext.emitDeviceEvent("memoryWarning", null)
      }
    } catch (_: Throwable) {
    }
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
      rtx5LifecycleExecutor.execute {
        try {
          nativeTrimRtx5BridgeMemory()
        } catch (_: UnsatisfiedLinkError) {
        } catch (_: Throwable) {
        }
      }
    }
    if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW && level != android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
      emitJsMemoryWarning()
    }
  }

  override fun onLowMemory() {
    super.onLowMemory()
    rtx5LifecycleExecutor.execute {
      try {
        nativeTrimRtx5BridgeMemory()
      } catch (_: UnsatisfiedLinkError) {
      } catch (_: Throwable) {
      }
    }
    emitJsMemoryWarning()
  }

  private fun configureRtx5OkHttpDispatcher() {
    // rtx5-okhttp-concurrency
    try {
      com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
        rtx5SharedOkHttpClient ?: synchronized(rtx5OkHttpLock) {
          rtx5SharedOkHttpClient ?: run {
            val client = com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this)
              .connectionPool(okhttp3.ConnectionPool(8, 25, java.util.concurrent.TimeUnit.SECONDS))
              .connectTimeout(15, java.util.concurrent.TimeUnit.SECONDS)
              .writeTimeout(15, java.util.concurrent.TimeUnit.SECONDS)
              .readTimeout(0, java.util.concurrent.TimeUnit.SECONDS)
              .build()
            client.dispatcher.maxRequests = 48
            client.dispatcher.maxRequestsPerHost = 16
            rtx5SharedOkHttpClient = client
            client
          }
        }
      }
    } catch (err: Throwable) {
      android.util.Log.w("RTX5TCP", "Failed to configure OkHttp Dispatcher concurrency", err)
    }
  }
`;

    contents = contents.replace(
      /super\.onCreate\(\)/,
      `super.onCreate()\n    configureRtx5OkHttpDispatcher()\n    startRtx5BinaryTcpBridge()\n    registerRtx5BridgeLifecycleCallbacks()`,
    );

    const lastBrace = contents.lastIndexOf('}');
    if (lastBrace !== -1) {
      contents =
        contents.slice(0, lastBrace) +
        helperMethod +
        '\n}\n';
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withBridgeMainActivityWebViewLifecycle(config) {
  return withMainActivity(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (contents.includes(WEBVIEW_LIFECYCLE_MARKER)) {
      return modConfig;
    }

    const webViewLifecycleMethods = `
  // ${WEBVIEW_LIFECYCLE_MARKER}
  private fun setWebViewsPaused(root: android.view.View?, paused: Boolean) {
    if (root == null) return
    if (root is android.webkit.WebView) {
      if (!root.isAttachedToWindow) return
      try {
        if (paused) {
          root.onPause()
        } else {
          root.onResume()
        }
      } catch (_: Throwable) {
      }
      return
    }
    if (root is android.view.ViewGroup) {
      for (i in 0 until root.childCount) {
        setWebViewsPaused(root.getChildAt(i), paused)
      }
    }
  }

  override fun onPause() {
    super.onPause()
    if (!isChangingConfigurations) {
      setWebViewsPaused(window?.decorView, true)
    }
  }

  override fun onResume() {
    super.onResume()
    setWebViewsPaused(window?.decorView, false)
  }
`;

    const lastBrace = contents.lastIndexOf('}');
    if (lastBrace !== -1) {
      contents =
        contents.slice(0, lastBrace) +
        webViewLifecycleMethods +
        '\n}\n';
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withWindowsShortCxxPath(config) {
  return withProjectBuildGradle(config, modConfig => {
    const marker = 'rtx5-windows-short-cxx';
    if (modConfig.modResults.contents.includes(marker)) {
      return modConfig;
    }
    modConfig.modResults.contents += `\n// ${marker}\nif (System.getProperty('os.name').toLowerCase().contains('windows')) {\n  subprojects { sub ->\n    sub.plugins.withId('com.android.library') {\n      sub.androidComponents.finalizeDsl { ext ->\n        if (ext.externalNativeBuild.cmake.path != null && ext.externalNativeBuild.cmake.buildStagingDirectory == null) {\n          ext.externalNativeBuild.cmake.buildStagingDirectory = new File("C:/r5/\${sub.name}")\n        }\n      }\n    }\n  }\n}\n`;
    return modConfig;
  });
}

function withIosAppDelegateBridgeLauncher(config) {
  return withAppDelegate(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (contents.includes(BRIDGE_MARKER)) {
      return modConfig;
    }

    const lang = modConfig.modResults.language;
    if (lang === 'swift') {
      const swiftSnippet = [
        '',
        `    // ${BRIDGE_MARKER}`,
        '    if let rtx5BridgeCls = NSClassFromString("Rtx5BinaryTcpBridgeLoader") as? NSObject.Type {',
        '      let rtx5Sel = NSSelectorFromString("ensureBridgeReady")',
        '      if rtx5BridgeCls.responds(to: rtx5Sel) {',
        '        _ = rtx5BridgeCls.perform(rtx5Sel)',
        '      }',
        '    }',
      ].join('\n');

      const didFinishSwiftRe = /(func\s+application\s*\([\s\S]*?didFinishLaunchingWithOptions[\s\S]*?\)\s*->\s*Bool\s*\{)/;
      if (didFinishSwiftRe.test(contents)) {
        contents = contents.replace(didFinishSwiftRe, `$1${swiftSnippet}`);
      }
    } else {
      const objcSnippet = [
        '',
        `  // ${BRIDGE_MARKER}`,
        '  Class rtx5BridgeCls = NSClassFromString(@"Rtx5BinaryTcpBridgeLoader");',
        '  SEL rtx5Sel = NSSelectorFromString(@"ensureBridgeReady");',
        '  if (rtx5BridgeCls && [rtx5BridgeCls respondsToSelector:rtx5Sel]) {',
        '#pragma clang diagnostic push',
        '#pragma clang diagnostic ignored "-Warc-performSelector-leaks"',
        '    [rtx5BridgeCls performSelector:rtx5Sel];',
        '#pragma clang diagnostic pop',
        '  }',
      ].join('\n');

      const didFinishObjcRe = /(-\s*\(BOOL\)\s*application:[\s\S]*?didFinishLaunchingWithOptions:[\s\S]*?\{)/;
      if (didFinishObjcRe.test(contents)) {
        contents = contents.replace(didFinishObjcRe, `$1${objcSnippet}`);
      }
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withIosBinaryTcpBridge(config) {
  return withDangerousMod(config, [
    'ios',
    async modConfig => {
      const platformProjectRoot = modConfig.modRequest.platformProjectRoot;
      const podDir = path.join(platformProjectRoot, 'Rtx5BinaryTcpBridge');
      fs.mkdirSync(podDir, { recursive: true });

      const buildScriptPath = path.join(podDir, 'build-ios-bridge.sh');
      const buildScriptContent = [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"',
        'PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"',
        'BRIDGE_ROOT="$PROJECT_ROOT/native/rtx5-mobile-bridge"',
        'BRIDGE_SRC="$BRIDGE_ROOT/desktop-clients"',
        'TARGET_SDK="iphoneos"',
        'TARGET_ARCH="arm64"',
        'if [ "${RTX5_IOS_SIMULATOR:-0}" = "1" ]; then',
        '  TARGET_SDK="iphonesimulator"',
        '  HOST_ARCH="$(uname -m)"',
        '  if [ "$HOST_ARCH" = "arm64" ]; then TARGET_ARCH="arm64"; else TARGET_ARCH="x86_64"; fi',
        'fi',
        'STAMP_FILE="$SCRIPT_DIR/.librtx5tcp.target"',
        'EXPECTED_TARGET="${TARGET_SDK}:${TARGET_ARCH}"',
        '',
        'if [ -f "$SCRIPT_DIR/librtx5tcp.a" ] && [ -f "$STAMP_FILE" ] && [ "$(cat "$STAMP_FILE")" = "$EXPECTED_TARGET" ]; then',
        '  NEWER_SRC="$(find "$BRIDGE_ROOT" \\( -name "*.go" -o -name "go.mod" -o -name "go.sum" \\) -newer "$SCRIPT_DIR/librtx5tcp.a" -print -quit 2>/dev/null || true)"',
        '  if [ -z "$NEWER_SRC" ]; then',
        '    echo "[RTX5TCP] librtx5tcp.a ($EXPECTED_TARGET) is up to date"',
        '    exit 0',
        '  fi',
        '  echo "[RTX5TCP] Go bridge sources changed ($NEWER_SRC); rebuilding librtx5tcp.a..."',
        'fi',
        '',
        'export PATH="/tmp/rtx5-go/go/bin:/opt/homebrew/bin:/usr/local/go/bin:/usr/local/bin:$PATH"',
        'NEED_GO=1',
        'if command -v go >/dev/null 2>&1; then',
        '  GO_VER="$(go version | awk \'{print $3}\')"',
        '  case "$GO_VER" in',
        '    go1.25*|go1.26*|go1.27*|go1.28*) NEED_GO=0 ;;',
        '  esac',
        'fi',
        'if [ "$NEED_GO" -eq 1 ]; then',
        '  ARCH="$(uname -m)"',
        '  if [ "$ARCH" = "arm64" ]; then GO_ARCH="arm64"; else GO_ARCH="amd64"; fi',
        '  echo "[RTX5TCP] Downloading Go 1.27.4 for darwin-${GO_ARCH}..."',
        '  rm -rf /tmp/rtx5-go',
        '  mkdir -p /tmp/rtx5-go',
        '  curl -fsSL "https://go.dev/dl/go1.27.4.darwin-${GO_ARCH}.tar.gz" | tar -xz -C /tmp/rtx5-go',
        '  export PATH="/tmp/rtx5-go/go/bin:$PATH"',
        'fi',
        '',
        'CLANG_PATH="$(xcrun --sdk "$TARGET_SDK" --find clang)"',
        'SDK_PATH="$(xcrun --sdk "$TARGET_SDK" --show-sdk-path)"',
        'CC_WRAPPER="/tmp/rtx5-ios-clang.sh"',
        'if [ "$TARGET_SDK" = "iphonesimulator" ]; then',
        '  cat > "$CC_WRAPPER" <<EOF',
        '#!/bin/sh',
        'exec "$CLANG_PATH" -target "${TARGET_ARCH}-apple-ios16.4-simulator" -isysroot "$SDK_PATH" "\\$@"',
        'EOF',
        '  if [ "$TARGET_ARCH" = "arm64" ]; then GO_TARGET_ARCH="arm64"; else GO_TARGET_ARCH="amd64"; fi',
        'else',
        '  cat > "$CC_WRAPPER" <<EOF',
        '#!/bin/sh',
        'exec "$CLANG_PATH" -arch arm64 -isysroot "$SDK_PATH" -miphoneos-version-min=16.4 "\\$@"',
        'EOF',
        '  GO_TARGET_ARCH="arm64"',
        'fi',
        'chmod +x "$CC_WRAPPER"',
        '',
        'echo "[RTX5TCP] Compiling Go Binary TCP Bridge (librtx5tcp.a) for ${EXPECTED_TARGET}..."',
        'cd "$BRIDGE_SRC"',
        'CGO_ENABLED=1 GOOS=ios GOARCH="$GO_TARGET_ARCH" CC="$CC_WRAPPER" \\',
        '  go build -mod=vendor -buildmode=c-archive -trimpath -ldflags="-s -w" \\',
        '  -o "$SCRIPT_DIR/librtx5tcp.a" ./cmd/rtx5-mobile-bridge',
        'printf "%s" "$EXPECTED_TARGET" > "$STAMP_FILE"',
        'echo "[RTX5TCP] Built $SCRIPT_DIR/librtx5tcp.a ($EXPECTED_TARGET)"',
        '',
      ].join('\n');
      fs.writeFileSync(buildScriptPath, buildScriptContent, 'utf8');
      try {
        fs.chmodSync(buildScriptPath, 0o755);
      } catch { }

      const objcLoaderPath = path.join(podDir, 'Rtx5BinaryTcpBridgeLoader.m');
      const objcLoaderContent = [
        '#import <Foundation/Foundation.h>',
        '#import <AVFoundation/AVFoundation.h>',
        '#import <UIKit/UIKit.h>',
        '#import <Network/Network.h>',
        '#import <objc/runtime.h>',
        '#include <dlfcn.h>',
        '#include <signal.h>',
        '#include <sys/socket.h>',
        '#include <sys/time.h>',
        '#include <netinet/in.h>',
        '#include <arpa/inet.h>',
        '#include <unistd.h>',
        '#include <string.h>',
        '',
        'extern void Rtx5StartMobileBridge(const char* cDataDir);',
        'extern int Rtx5EnsureMobileBridgeActive(const char* cDataDir);',
        'extern void Rtx5SuspendMobileBridge(void);',
        'extern void Rtx5TrimMobileBridgeMemory(void);',
        'extern void Rtx5NotifyMobileNetworkChanged(void);',
        '',
        'static nw_path_monitor_t gRtx5PathMonitor = nil;',
        'static BOOL gRtx5AppInBackground = NO;',
        'static BOOL gRtx5HasInitialPath = NO;',
        'static nw_path_status_t gRtx5LastPathStatus = nw_path_status_invalid;',
        'static int gRtx5LastInterfaceMask = -1;',
        'static CFAbsoluteTime gRtx5LastNetNotifyAt = 0.0;',
        'typedef void (*Rtx5SentryStartOptionsIMP)(id, SEL, id);',
        'typedef void (*Rtx5SentryStartConfigureIMP)(id, SEL, id);',
        'typedef void (*Rtx5RNSentryInitNativeSdkIMP)(id, SEL, id, id, id);',
        'static Rtx5SentryStartOptionsIMP gOrigSentryStartWithOptionsIMP = NULL;',
        'static Rtx5SentryStartConfigureIMP gOrigSentryStartWithConfigureIMP = NULL;',
        'static Rtx5RNSentryInitNativeSdkIMP gOrigRNSentryInitNativeSdkIMP = NULL;',
        'static BOOL gRtx5SentryOptionsGuarded = NO;',
        'static BOOL gRtx5SentryConfigureGuarded = NO;',
        'static BOOL gRtx5RNSentryInitGuarded = NO;',
        '',
        'typedef NSURLSessionConfiguration * _Nullable (^Rtx5URLSessionConfigProvider)(void);',
        'typedef void (*Rtx5SetRCTSessionProviderFn)(Rtx5URLSessionConfigProvider);',
        '',
        '@interface Rtx5BinaryTcpBridgeLoader : NSObject',
        '+ (nullable id)ensureBridgeReady;',
        '+ (void)handleForegroundResume;',
        '+ (void)handleBackgroundSuspend;',
        '+ (void)handleMemoryWarning;',
        '+ (void)installSentrySigpipeGuard;',
        '@end',
        '',
        '@implementation Rtx5BinaryTcpBridgeLoader',
        '',
        '+ (void)load {',
        `  // ${BRIDGE_MARKER}`,
        '  // Ignore process-wide SIGPIPE (Apple QA1842) before any socket I/O runs so writing',
        '  // to an iOS background-reclaimed BSD/loopback/Go socket returns EPIPE instead of',
        '  // killing the app with fatal Signal 13 (`RTX5-MOBILE-3` / `RTX5-MOBILE-6`).',
        '  signal(SIGPIPE, SIG_IGN);',
        '  // Install Sentry SIGPIPE guard immediately in +load (pure ObjC runtime, zero Go calls)',
        '  // so even native AppDelegate/Expo Sentry auto-init restores SIG_IGN synchronously.',
        '  [self installSentrySigpipeGuard];',
        '  // IMPORTANT: Never call into the Go c-archive inside +load.',
        '  // Apple dyld runs ObjC +load BEFORE __TEXT,__init_offsets (Go _rt0_arm64_ios_lib).',
        '  // Register pure UIKit lifecycle observers here; AppDelegate.didFinishLaunchingWithOptions',
        '  // calls +ensureBridgeReady after dyld constructors complete and before JS starts.',
        '  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];',
        '  [center addObserverForName:UIApplicationDidFinishLaunchingNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    [self ensureBridgeReady];',
        '  }];',
        '  [center addObserverForName:UIApplicationWillResignActiveNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    // Re-assert SIG_IGN after deferred Frame-0 SDK init (e.g. SentryCrash) before',
        '    // any inactive->background socket teardown runs (`RTX5-MOBILE-3` / `RTX5-MOBILE-6`).',
        '    signal(SIGPIPE, SIG_IGN);',
        '  }];',
        '  [center addObserverForName:UIApplicationDidEnterBackgroundNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    [self handleBackgroundSuspend];',
        '  }];',
        '  [center addObserverForName:UIApplicationWillEnterForegroundNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    [self handleForegroundResume];',
        '  }];',
        '  [center addObserverForName:UIApplicationDidReceiveMemoryWarningNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    [self handleMemoryWarning];',
        '  }];',
        '  // Scene-based foreground & background transitions (RTX5-MOBILE-N): re-assert SIG_IGN',
        '  // immediately on scene deactivate/foreground and ensure scene-based background entry',
        '  // suspends the Go bridge even if UIApplicationDidEnterBackground arrives late.',
        '  if (@available(iOS 13.0, *)) {',
        '    [center addObserverForName:UISceneWillDeactivateNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      signal(SIGPIPE, SIG_IGN);',
        '    }];',
        '    [center addObserverForName:UISceneDidEnterBackgroundNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      [self handleBackgroundSuspend];',
        '    }];',
        '    [center addObserverForName:UISceneWillEnterForegroundNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      signal(SIGPIPE, SIG_IGN);',
        '    }];',
        '    [center addObserverForName:UISceneDidActivateNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      signal(SIGPIPE, SIG_IGN);',
        '    }];',
        '  }',
        '}',
        '',
        '+ (NSString *)bridgeDataDir {',
        '  NSArray<NSString *> *paths = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);',
        '  return paths.firstObject ?: NSTemporaryDirectory();',
        '}',
        '',
        '+ (BOOL)isLocalBridgeListening {',
        '  int sock = socket(AF_INET, SOCK_STREAM, 0);',
        '  if (sock < 0) {',
        '    return NO;',
        '  }',
        '  int noSigPipe = 1;',
        '  setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, sizeof(noSigPipe));',
        '  struct timeval tv;',
        '  tv.tv_sec = 0;',
        '  tv.tv_usec = 100000;',
        '  setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));',
        '  setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));',
        '  struct sockaddr_in addr;',
        '  memset(&addr, 0, sizeof(addr));',
        '  addr.sin_family = AF_INET;',
        '  addr.sin_port = htons(18404);',
        '  inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);',
        '  int res = connect(sock, (struct sockaddr *)&addr, sizeof(addr));',
        '  close(sock);',
        '  return res == 0;',
        '}',
        '',
        '+ (void)configureURLSessionConcurrency {',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    Rtx5URLSessionConfigProvider provider = ^NSURLSessionConfiguration * _Nullable(void) {',
        '      NSURLSessionConfiguration *config = [NSURLSessionConfiguration defaultSessionConfiguration];',
        '      config.HTTPMaximumConnectionsPerHost = 16;',
        '      config.URLCache = nil;',
        '      config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;',
        '      config.waitsForConnectivity = NO;',
        '      config.networkServiceType = NSURLNetworkServiceTypeResponsiveData;',
        '      config.timeoutIntervalForRequest = 45.0;',
        '      config.timeoutIntervalForResource = 604800.0;',
        '      config.HTTPShouldSetCookies = YES;',
        '      config.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyAlways;',
        '      config.HTTPCookieStorage = [NSHTTPCookieStorage sharedHTTPCookieStorage];',
        '      return config;',
        '    };',
        '',
        '    // 1. React Native RCTHTTPRequestHandler (XMLHttpRequest / whatwg-fetch)',
        '    Rtx5SetRCTSessionProviderFn setRctProvider =',
        '      (Rtx5SetRCTSessionProviderFn)dlsym(RTLD_DEFAULT, "RCTSetCustomNSURLSessionConfigurationProvider");',
        '    if (setRctProvider != NULL) {',
        '      setRctProvider(provider);',
        '    }',
        '',
        '    // 2. Expo SDK 58 ExpoFetchModule (WinterCG globalThis.fetch)',
        '    Class exFetchExt = NSClassFromString(@"EXFetchCustomExtension");',
        '    SEL setExpoSel = NSSelectorFromString(@"setCustomURLSessionConfigurationProvider:");',
        '    if (exFetchExt && [exFetchExt respondsToSelector:setExpoSel]) {',
        '      dispatch_block_t applyExpo = ^{',
        '#pragma clang diagnostic push',
        '#pragma clang diagnostic ignored "-Warc-performSelector-leaks"',
        '        [exFetchExt performSelector:setExpoSel withObject:provider];',
        '#pragma clang diagnostic pop',
        '      };',
        '      if ([NSThread isMainThread]) {',
        '        applyExpo();',
        '      } else {',
        '        dispatch_sync(dispatch_get_main_queue(), applyExpo);',
        '      }',
        '    }',
        '  });',
        '}',
        '',
        '+ (dispatch_queue_t)webSocketDelegateQueue {',
        '  static dispatch_queue_t queue = nil;',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    dispatch_queue_attr_t attr = dispatch_queue_attr_make_with_qos_class(',
        '      DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INITIATED, 0);',
        '    queue = dispatch_queue_create("com.rtx5.websocket.delegate", attr);',
        '  });',
        '  return queue;',
        '}',
        '',
        '+ (void)configureWebSocketDelegateQueue {',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    // Offload RCTWebSocketModule (and SRWebSocket delegateDispatchQueue) off',
        '    // dispatch_get_main_queue() onto a dedicated serial background queue so',
        '    // market/order WebSocket frames and base64 decoding never stall the 120Hz',
        '    // UIKit Main Thread. Verified thread-safe in RN 0.88: RCTWebSocketModule',
        '    // touches zero UIKit APIs, RCTBlobManager serializes on methodQueue +',
        '    // std::mutex, and RCTEventEmitter invokes JS via thread-safe RuntimeExecutor.',
        '    Class wsCls = NSClassFromString(@"RCTWebSocketModule");',
        '    if (!wsCls) {',
        '      return;',
        '    }',
        '    Method methodQueueMethod = class_getInstanceMethod(wsCls, @selector(methodQueue));',
        '    if (!methodQueueMethod) {',
        '      return;',
        '    }',
        '    dispatch_queue_t wsQueue = [self webSocketDelegateQueue];',
        '    IMP offloadedImp = imp_implementationWithBlock(^dispatch_queue_t(__unused id selfObj) {',
        '      return wsQueue;',
        '    });',
        '    method_setImplementation(methodQueueMethod, offloadedImp);',
        '  });',
        '}',
        '',
        '+ (void)scheduleDeferredSigpipeReassert {',
        '  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(250 * NSEC_PER_MSEC)), [self lifecycleQueue], ^{',
        '    signal(SIGPIPE, SIG_IGN);',
        '  });',
        '}',
        '',
        '+ (void)installSentrySigpipeGuard {',
        '  // Close the Frame-0 SIGPIPE race window to zero milliseconds: SentryCrash',
        '  // (Sentry-cocoa) installs its signal handlers inside +[SentrySDK start...],',
        '  // briefly replacing SIG_IGN for SIGPIPE. Wrapping the start methods lets',
        '  // us restore SIG_IGN synchronously on the very next line after the',
        '  // original implementation returns (`RTX5-MOBILE-P` / `RTX5-MOBILE-H` /',
        '  // `RTX5-MOBILE-C`), and retry per-target if a class loads after +load.',
        '  signal(SIGPIPE, SIG_IGN);',
        '  @synchronized(self) {',
        '    Class sentryCls = NSClassFromString(@"SentrySDK");',
        '    if (sentryCls) {',
        '      if (!gRtx5SentryOptionsGuarded) {',
        '        SEL startWithOptionsSel = @selector(startWithOptions:);',
        '        Method startWithOptionsMethod = class_getClassMethod(sentryCls, startWithOptionsSel);',
        '        if (startWithOptionsMethod) {',
        '          gOrigSentryStartWithOptionsIMP = (Rtx5SentryStartOptionsIMP)method_getImplementation(startWithOptionsMethod);',
        '          IMP rtx5StartWithOptionsImp = imp_implementationWithBlock(^(id selfObj, id arg) {',
        '            if (gOrigSentryStartWithOptionsIMP) {',
        '              gOrigSentryStartWithOptionsIMP(selfObj, startWithOptionsSel, arg);',
        '            }',
        '            signal(SIGPIPE, SIG_IGN);',
        '            [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '          });',
        '          method_setImplementation(startWithOptionsMethod, rtx5StartWithOptionsImp);',
        '          gRtx5SentryOptionsGuarded = YES;',
        '        }',
        '      }',
        '      if (!gRtx5SentryConfigureGuarded) {',
        '        SEL startWithConfigureSel = @selector(startWithConfigureOptions:);',
        '        Method startWithConfigureMethod = class_getClassMethod(sentryCls, startWithConfigureSel);',
        '        if (startWithConfigureMethod) {',
        '          gOrigSentryStartWithConfigureIMP = (Rtx5SentryStartConfigureIMP)method_getImplementation(startWithConfigureMethod);',
        '          IMP rtx5StartWithConfigureImp = imp_implementationWithBlock(^(id selfObj, id arg) {',
        '            if (gOrigSentryStartWithConfigureIMP) {',
        '              gOrigSentryStartWithConfigureIMP(selfObj, startWithConfigureSel, arg);',
        '            }',
        '            signal(SIGPIPE, SIG_IGN);',
        '            [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '          });',
        '          method_setImplementation(startWithConfigureMethod, rtx5StartWithConfigureImp);',
        '          gRtx5SentryConfigureGuarded = YES;',
        '        }',
        '      }',
        '    }',
        '    Class rnSentryCls = NSClassFromString(@"RNSentry");',
        '    if (rnSentryCls && !gRtx5RNSentryInitGuarded) {',
        '      SEL initNativeSdkSel = NSSelectorFromString(@"initNativeSdk:resolve:reject:");',
        '      Method initNativeSdkMethod = class_getInstanceMethod(rnSentryCls, initNativeSdkSel);',
        '      if (initNativeSdkMethod) {',
        '        gOrigRNSentryInitNativeSdkIMP = (Rtx5RNSentryInitNativeSdkIMP)method_getImplementation(initNativeSdkMethod);',
        '        IMP rtx5InitImp = imp_implementationWithBlock(^(id selfObj, id arg1, id arg2, id arg3) {',
        '          if (gOrigRNSentryInitNativeSdkIMP) {',
        '            gOrigRNSentryInitNativeSdkIMP(selfObj, initNativeSdkSel, arg1, arg2, arg3);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(initNativeSdkMethod, rtx5InitImp);',
        '        gRtx5RNSentryInitGuarded = YES;',
        '      }',
        '    }',
        '  }',
        '}',
        '',
        '+ (dispatch_queue_t)lifecycleQueue {',
        '  static dispatch_queue_t queue = nil;',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    queue = dispatch_queue_create("com.rtx5.bridge.lifecycle", DISPATCH_QUEUE_SERIAL);',
        '  });',
        '  return queue;',
        '}',
        '',
        '+ (int)interfaceTypeMaskForPath:(nw_path_t)path {',
        '  if (path == nil) {',
        '    return 0;',
        '  }',
        '  int mask = 0;',
        '  if (nw_path_uses_interface_type(path, nw_interface_type_wifi)) {',
        '    mask |= 1;',
        '  }',
        '  if (nw_path_uses_interface_type(path, nw_interface_type_cellular)) {',
        '    mask |= 2;',
        '  }',
        '  if (nw_path_uses_interface_type(path, nw_interface_type_wired)) {',
        '    mask |= 4;',
        '  }',
        '  return mask;',
        '}',
        '',
        '+ (void)startNetworkPathMonitorIfNeeded {',
        '  static dispatch_once_t monitorOnce;',
        '  dispatch_once(&monitorOnce, ^{',
        '    nw_path_monitor_t monitor = nw_path_monitor_create();',
        '    if (monitor == nil) {',
        '      return;',
        '    }',
        '    gRtx5PathMonitor = monitor;',
        '    nw_path_monitor_set_update_handler(monitor, ^(nw_path_t _Nonnull path) {',
        '      nw_path_status_t status = nw_path_get_status(path);',
        '      int ifaceMask = [self interfaceTypeMaskForPath:path];',
        '      if (!gRtx5HasInitialPath) {',
        '        gRtx5HasInitialPath = YES;',
        '        gRtx5LastPathStatus = status;',
        '        gRtx5LastInterfaceMask = ifaceMask;',
        '        return;',
        '      }',
        '      BOOL changed = (status != gRtx5LastPathStatus) || (ifaceMask != gRtx5LastInterfaceMask);',
        '      gRtx5LastPathStatus = status;',
        '      gRtx5LastInterfaceMask = ifaceMask;',
        '      if (!changed || status != nw_path_status_satisfied) {',
        '        return;',
        '      }',
        '      if (gRtx5AppInBackground) {',
        '        return;',
        '      }',
        '      CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();',
        '      if (gRtx5LastNetNotifyAt > 0.0 && (now - gRtx5LastNetNotifyAt) < 1.0) {',
        '        return;',
        '      }',
        '      gRtx5LastNetNotifyAt = now;',
        '      signal(SIGPIPE, SIG_IGN);',
        '      Rtx5NotifyMobileNetworkChanged();',
        '    });',
        '    nw_path_monitor_set_queue(monitor, [self lifecycleQueue]);',
        '    nw_path_monitor_start(monitor);',
        '  });',
        '}',
        '',
        '+ (void)configureAmbientAudioSession {',
        '  // Keep the app audio session in Ambient + MixWithOthers so iOS strictly',
        '  // obeys the physical Ring/Silent switch and never pauses background music.',
        '  @try {',
        '    AVAudioSession *session = [AVAudioSession sharedInstance];',
        '    NSError *err = nil;',
        '    [session setCategory:AVAudioSessionCategoryAmbient',
        '             withOptions:AVAudioSessionCategoryOptionMixWithOthers',
        '                   error:&err];',
        '  } @catch (__unused NSException *ex) {',
        '  }',
        '}',
        '',
        '+ (BOOL)startBridgeOnceIfNeeded {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  [self configureAmbientAudioSession];',
        '  [self configureURLSessionConcurrency];',
        '  [self configureWebSocketDelegateQueue];',
        '  [self installSentrySigpipeGuard];',
        '  static dispatch_once_t startOnce;',
        '  __block BOOL didColdStart = NO;',
        '  dispatch_once(&startOnce, ^{',
        '    didColdStart = YES;',
        '    NSString *docsDir = [self bridgeDataDir];',
        '    Rtx5StartMobileBridge([docsDir UTF8String]);',
        '    [self startNetworkPathMonitorIfNeeded];',
        '    // Re-assert SIG_IGN after deferred Frame-0 JS SDK init (RNSentry.initNativeSdk',
        '    // installs SentryCrashMonitor_Signal right after Frame 0 paints) so the initial',
        '    // foreground session never runs with an unignored SIGPIPE handler (`RTX5-MOBILE-D`).',
        '    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), [self lifecycleQueue], ^{',
        '      signal(SIGPIPE, SIG_IGN);',
        '    });',
        '    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(4.0 * NSEC_PER_SEC)), [self lifecycleQueue], ^{',
        '      signal(SIGPIPE, SIG_IGN);',
        '    });',
        '    // Poll local listener readiness on the serial lifecycle queue instead of',
        '    // sleeping up to 2.0s on the UIKit Main Thread during app launch.',
        '    dispatch_async([self lifecycleQueue], ^{',
        '      CFAbsoluteTime deadline = CFAbsoluteTimeGetCurrent() + 2.0;',
        '      while (CFAbsoluteTimeGetCurrent() < deadline) {',
        '        if ([self isLocalBridgeListening]) {',
        '          NSLog(@"[RTX5TCP] iOS in-process bridge ready on 127.0.0.1:18404");',
        '          return;',
        '        }',
        '        usleep(15000);',
        '      }',
        '      NSLog(@"[RTX5TCP] iOS bridge started in-process (continuing launch)");',
        '    });',
        '  });',
        '  return didColdStart;',
        '}',
        '',
        '+ (nullable id)ensureBridgeReady {',
        '  BOOL didColdStart = [self startBridgeOnceIfNeeded];',
        '  if (!didColdStart) {',
        '    NSString *docsDir = [self bridgeDataDir];',
        '    dispatch_async([self lifecycleQueue], ^{',
        '      if (![self isLocalBridgeListening]) {',
        '        Rtx5EnsureMobileBridgeActive([docsDir UTF8String]);',
        '      }',
        '    });',
        '  }',
        '  return nil;',
        '}',
        '',
        '+ (void)handleBackgroundSuspend {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  UIApplication *app = [UIApplication sharedApplication];',
        '  __block UIBackgroundTaskIdentifier bgTask = UIBackgroundTaskInvalid;',
        '  void (^finishBgTaskOnMain)(void) = ^{',
        '    dispatch_async(dispatch_get_main_queue(), ^{',
        '      if (bgTask != UIBackgroundTaskInvalid) {',
        '        UIBackgroundTaskIdentifier taskToEnd = bgTask;',
        '        bgTask = UIBackgroundTaskInvalid;',
        '        [app endBackgroundTask:taskToEnd];',
        '      }',
        '    });',
        '  };',
        '  bgTask = [app beginBackgroundTaskWithName:@"Rtx5BridgeSuspend" expirationHandler:^{',
        '    finishBgTaskOnMain();',
        '  }];',
        '  dispatch_async([self lifecycleQueue], ^{',
        '    signal(SIGPIPE, SIG_IGN);',
        '    if (gRtx5AppInBackground) {',
        '      finishBgTaskOnMain();',
        '      return;',
        '    }',
        '    gRtx5AppInBackground = YES;',
        '    Rtx5SuspendMobileBridge();',
        '    signal(SIGPIPE, SIG_IGN);',
        '    finishBgTaskOnMain();',
        '  });',
        '}',
        '',
        '+ (void)handleMemoryWarning {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  dispatch_async([self lifecycleQueue], ^{',
        '    Rtx5TrimMobileBridgeMemory();',
        '  });',
        '}',
        '',
        '+ (void)handleForegroundResume {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  [self configureAmbientAudioSession];',
        '  BOOL didColdStart = [self startBridgeOnceIfNeeded];',
        '  dispatch_async([self lifecycleQueue], ^{',
        '    gRtx5AppInBackground = NO;',
        '    if (!didColdStart) {',
        '      NSString *docsDir = [self bridgeDataDir];',
        '      Rtx5EnsureMobileBridgeActive([docsDir UTF8String]);',
        '    }',
        '  });',
        '}',
        '',
        '@end',
        '',
      ].join('\n');
      fs.writeFileSync(objcLoaderPath, objcLoaderContent, 'utf8');

      const podspecPath = path.join(podDir, 'Rtx5BinaryTcpBridge.podspec');
      const podspecContent = [
        'Pod::Spec.new do |s|',
        '  s.name         = "Rtx5BinaryTcpBridge"',
        '  s.version      = "1.1.0"',
        '  s.summary      = "RTX5 Native Encrypted Binary TCP Bridge for iOS"',
        '  s.homepage     = "https://rtx5.app"',
        '  s.license      = { :type => "Proprietary" }',
        '  s.authors      = { "RTX5" => "support@rtx5.app" }',
        '  s.platforms    = { :ios => "16.4" }',
        '  s.source       = { :path => "." }',
        '  s.source_files = "Rtx5BinaryTcpBridgeLoader.m"',
        '  s.vendored_libraries = "librtx5tcp.a"',
        '  s.frameworks   = "Foundation", "CoreFoundation", "AVFoundation", "Security", "UIKit", "Network"',
        '  s.user_target_xcconfig = {',
        '    "OTHER_LDFLAGS" => "$(inherited) -ObjC -Wl,-u,_Rtx5StartMobileBridge -Wl,-u,_Rtx5EnsureMobileBridgeActive -Wl,-u,_Rtx5SuspendMobileBridge -Wl,-u,_Rtx5TrimMobileBridgeMemory -Wl,-u,_Rtx5NotifyMobileNetworkChanged -Wl,-u,_OBJC_CLASS_$_Rtx5BinaryTcpBridgeLoader"',
        '  }',
        'end',
        '',
      ].join('\n');
      fs.writeFileSync(podspecPath, podspecContent, 'utf8');

      const podfilePath = path.join(platformProjectRoot, 'Podfile');
      if (fs.existsSync(podfilePath)) {
        let podfile = fs.readFileSync(podfilePath, 'utf8');
        if (!podfile.includes('Rtx5BinaryTcpBridge')) {
          const prebuildHook = [
            `# ${BRIDGE_MARKER}`,
            'system("bash", File.join(__dir__, "Rtx5BinaryTcpBridge", "build-ios-bridge.sh")) or raise "Failed to build librtx5tcp.a for iOS"',
            '',
          ].join('\n');
          podfile = prebuildHook + podfile.replace(
            /use_expo_modules!/,
            `pod 'Rtx5BinaryTcpBridge', :path => './Rtx5BinaryTcpBridge'\n  use_expo_modules!`,
          );
          fs.writeFileSync(podfilePath, podfile, 'utf8');
        }
      }

      return modConfig;
    },
  ]);
}

module.exports = function withRtx5BinaryTcpBridge(config) {
  config = withBridgeManifestAttributes(config);
  config = withBridgeJniLibsCopy(config);
  config = withBridgeMainApplicationLauncher(config);
  config = withBridgeMainActivityWebViewLifecycle(config);
  config = withWindowsShortCxxPath(config);
  config = withIosAppDelegateBridgeLauncher(config);
  config = withIosBinaryTcpBridge(config);
  return config;
};
