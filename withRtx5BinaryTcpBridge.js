const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  withAndroidManifest,
  withAppDelegate,
  withDangerousMod,
  withMainApplication,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const BRIDGE_MARKER = 'rtx5-binary-tcp-bridge';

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

      return modConfig;
    },
  ]);
}

function withBridgeMainApplicationLauncher(config) {
  return withMainApplication(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (contents.includes(BRIDGE_MARKER)) {
      return modConfig;
    }

    const helperMethod = `
  private external fun nativeStartRtx5Bridge(dataDir: String)
  private external fun nativeEnsureRtx5BridgeActive(dataDir: String): Boolean
  private external fun nativeSuspendRtx5Bridge()
  private external fun nativeTrimRtx5BridgeMemory()

  private val rtx5LifecycleExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
  private var rtx5StartedActivities = 0

  private fun startRtx5BinaryTcpBridge() {
    // ${BRIDGE_MARKER}
    // Load librtx5tcp.so and wait for its local loopback listener off the
    // Android Main UI Thread so Application.onCreate() never stalls cold start
    // (previously blocked up to 1,200ms before React Native could boot).
    // Because rtx5LifecycleExecutor is a single-thread serial executor, later
    // lifecycle hooks (onActivityStarted / onTrimMemory) naturally queue after
    // nativeStartRtx5Bridge completes.
    val bridgeDataDir = filesDir.absolutePath
    rtx5LifecycleExecutor.execute {
      try {
        System.loadLibrary("rtx5tcp")
        try {
          nativeStartRtx5Bridge(bridgeDataDir)
        } catch (jniErr: Throwable) {
          android.util.Log.w("RTX5TCP", "nativeStartRtx5Bridge JNI call fallback to JNI_OnLoad", jniErr)
        }
        val deadline = System.currentTimeMillis() + 1200L
        while (System.currentTimeMillis() < deadline) {
          try {
            java.net.Socket().use { sock ->
              sock.connect(java.net.InetSocketAddress("127.0.0.1", 18404), 30)
              android.util.Log.i("RTX5TCP", "librtx5tcp.so in-process bridge ready on 127.0.0.1:18404")
              return@execute
            }
          } catch (_: Throwable) {
            Thread.sleep(15)
          }
        }
        android.util.Log.i("RTX5TCP", "librtx5tcp.so loaded in-process (continuing startup)")
      } catch (outer: Throwable) {
        android.util.Log.e("RTX5TCP", "startRtx5BinaryTcpBridge fatal error", outer)
      }
    }
  }

  private fun registerRtx5BridgeLifecycleCallbacks() {
    registerActivityLifecycleCallbacks(object : android.app.Application.ActivityLifecycleCallbacks {
      override fun onActivityCreated(activity: android.app.Activity, savedInstanceState: android.os.Bundle?) {}
      override fun onActivityStarted(activity: android.app.Activity) {
        val wasBackground = rtx5StartedActivities == 0
        rtx5StartedActivities += 1
        if (wasBackground) {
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
  }

  private fun configureRtx5OkHttpDispatcher() {
    // rtx5-okhttp-concurrency
    try {
      com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
        val client = com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this).build()
        client.dispatcher.maxRequests = 48
        client.dispatcher.maxRequestsPerHost = 16
        client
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
        '#import <UIKit/UIKit.h>',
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
        '',
        'typedef NSURLSessionConfiguration * _Nullable (^Rtx5URLSessionConfigProvider)(void);',
        'typedef void (*Rtx5SetRCTSessionProviderFn)(Rtx5URLSessionConfigProvider);',
        '',
        '@interface Rtx5BinaryTcpBridgeLoader : NSObject',
        '+ (nullable id)ensureBridgeReady;',
        '+ (void)handleForegroundResume;',
        '+ (void)handleBackgroundSuspend;',
        '+ (void)handleMemoryWarning;',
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
        '+ (dispatch_queue_t)lifecycleQueue {',
        '  static dispatch_queue_t queue = nil;',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    queue = dispatch_queue_create("com.rtx5.bridge.lifecycle", DISPATCH_QUEUE_SERIAL);',
        '  });',
        '  return queue;',
        '}',
        '',
        '+ (BOOL)startBridgeOnceIfNeeded {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  [self configureURLSessionConcurrency];',
        '  static dispatch_once_t startOnce;',
        '  __block BOOL didColdStart = NO;',
        '  dispatch_once(&startOnce, ^{',
        '    didColdStart = YES;',
        '    NSString *docsDir = [self bridgeDataDir];',
        '    Rtx5StartMobileBridge([docsDir UTF8String]);',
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
        '    Rtx5SuspendMobileBridge();',
        '    finishBgTaskOnMain();',
        '  });',
        '}',
        '',
        '+ (void)handleMemoryWarning {',
        '  dispatch_async([self lifecycleQueue], ^{',
        '    Rtx5TrimMobileBridgeMemory();',
        '  });',
        '}',
        '',
        '+ (void)handleForegroundResume {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  BOOL didColdStart = [self startBridgeOnceIfNeeded];',
        '  if (!didColdStart) {',
        '    NSString *docsDir = [self bridgeDataDir];',
        '    dispatch_async([self lifecycleQueue], ^{',
        '      Rtx5EnsureMobileBridgeActive([docsDir UTF8String]);',
        '    });',
        '  }',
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
        '  s.frameworks   = "Foundation", "CoreFoundation", "Security", "UIKit"',
        '  s.user_target_xcconfig = {',
        '    "OTHER_LDFLAGS" => "$(inherited) -ObjC -Wl,-u,_Rtx5StartMobileBridge -Wl,-u,_Rtx5EnsureMobileBridgeActive -Wl,-u,_Rtx5SuspendMobileBridge -Wl,-u,_Rtx5TrimMobileBridgeMemory -Wl,-u,_OBJC_CLASS_$_Rtx5BinaryTcpBridgeLoader"',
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
  config = withWindowsShortCxxPath(config);
  config = withIosAppDelegateBridgeLauncher(config);
  config = withIosBinaryTcpBridge(config);
  return config;
};
