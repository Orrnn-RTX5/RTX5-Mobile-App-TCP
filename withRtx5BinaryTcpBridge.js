const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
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

function withBridgeJniLibsCopy(config) {
  return withDangerousMod(config, [
    'android',
    async modConfig => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const platformProjectRoot = modConfig.modRequest.platformProjectRoot;
      const srcRoot = path.join(projectRoot, 'native', 'jniLibs');
      const dstRoot = path.join(platformProjectRoot, 'app', 'src', 'main', 'jniLibs');

      for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86']) {
        const srcFile = path.join(srcRoot, abi, 'librtx5tcp.so');
        const dstDir = path.join(dstRoot, abi);
        const dstFile = path.join(dstDir, 'librtx5tcp.so');
        if (fs.existsSync(srcFile)) {
          fs.mkdirSync(dstDir, { recursive: true });
          fs.copyFileSync(srcFile, dstFile);
          try {
            fs.chmodSync(dstFile, 0o755);
          } catch {}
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

  private fun startRtx5BinaryTcpBridge() {
    // ${BRIDGE_MARKER}
    try {
      System.loadLibrary("rtx5tcp")
      try {
        nativeStartRtx5Bridge(filesDir.absolutePath)
      } catch (jniErr: Throwable) {
        android.util.Log.w("RTX5TCP", "nativeStartRtx5Bridge JNI call fallback to JNI_OnLoad", jniErr)
      }
      val deadline = System.currentTimeMillis() + 1200L
      while (System.currentTimeMillis() < deadline) {
        try {
          java.net.Socket().use { sock ->
            sock.connect(java.net.InetSocketAddress("127.0.0.1", 18404), 30)
            android.util.Log.i("RTX5TCP", "librtx5tcp.so in-process bridge ready on 127.0.0.1:18404")
            return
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

  private fun configureRtx5OkHttpDispatcher() {
    // rtx5-okhttp-concurrency
    try {
      com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
        val client = com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this).build()
        client.dispatcher.maxRequests = 128
        client.dispatcher.maxRequestsPerHost = 32
        client
      }
    } catch (err: Throwable) {
      android.util.Log.w("RTX5TCP", "Failed to raise OkHttp Dispatcher concurrency", err)
    }
  }
`;

    contents = contents.replace(
      /super\.onCreate\(\)/,
      `super.onCreate()\n    configureRtx5OkHttpDispatcher()\n    startRtx5BinaryTcpBridge()`,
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
        'BRIDGE_SRC="$PROJECT_ROOT/native/rtx5-mobile-bridge/desktop-clients"',
        '',
        'if [ -f "$SCRIPT_DIR/librtx5tcp.a" ]; then',
        '  echo "[RTX5TCP] librtx5tcp.a already built"',
        '  exit 0',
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
        'CLANG_PATH="$(xcrun --sdk iphoneos --find clang)"',
        'SDK_PATH="$(xcrun --sdk iphoneos --show-sdk-path)"',
        'CC_WRAPPER="/tmp/rtx5-ios-clang.sh"',
        'cat > "$CC_WRAPPER" <<EOF',
        '#!/bin/sh',
        'exec "$CLANG_PATH" -arch arm64 -isysroot "$SDK_PATH" -miphoneos-version-min=15.1 "\\$@"',
        'EOF',
        'chmod +x "$CC_WRAPPER"',
        '',
        'echo "[RTX5TCP] Compiling Go Binary TCP Bridge (librtx5tcp.a) for iOS arm64..."',
        'cd "$BRIDGE_SRC"',
        'CGO_ENABLED=1 GOOS=ios GOARCH=arm64 CC="$CC_WRAPPER" \\',
        '  go build -mod=vendor -buildmode=c-archive -trimpath -ldflags="-s -w" \\',
        '  -o "$SCRIPT_DIR/librtx5tcp.a" ./cmd/rtx5-mobile-bridge',
        'echo "[RTX5TCP] Built $SCRIPT_DIR/librtx5tcp.a"',
        '',
      ].join('\n');
      fs.writeFileSync(buildScriptPath, buildScriptContent, 'utf8');
      try {
        fs.chmodSync(buildScriptPath, 0o755);
      } catch {}

      const objcLoaderPath = path.join(podDir, 'Rtx5BinaryTcpBridgeLoader.m');
      const objcLoaderContent = [
        '#import <Foundation/Foundation.h>',
        '#include <sys/socket.h>',
        '#include <netinet/in.h>',
        '#include <arpa/inet.h>',
        '#include <unistd.h>',
        '#include <string.h>',
        '',
        'extern void Rtx5StartMobileBridge(const char* cDataDir);',
        '',
        '@interface Rtx5BinaryTcpBridgeLoader : NSObject',
        '@end',
        '',
        '@implementation Rtx5BinaryTcpBridgeLoader',
        '',
        '+ (void)load {',
        `  // ${BRIDGE_MARKER}`,
        '  NSArray<NSString *> *paths = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);',
        '  NSString *docsDir = paths.firstObject ?: NSTemporaryDirectory();',
        '  Rtx5StartMobileBridge([docsDir UTF8String]);',
        '',
        '  CFAbsoluteTime deadline = CFAbsoluteTimeGetCurrent() + 1.2;',
        '  while (CFAbsoluteTimeGetCurrent() < deadline) {',
        '    int sock = socket(AF_INET, SOCK_STREAM, 0);',
        '    if (sock >= 0) {',
        '      struct sockaddr_in addr;',
        '      memset(&addr, 0, sizeof(addr));',
        '      addr.sin_family = AF_INET;',
        '      addr.sin_port = htons(18404);',
        '      inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);',
        '      int res = connect(sock, (struct sockaddr *)&addr, sizeof(addr));',
        '      close(sock);',
        '      if (res == 0) {',
        '        NSLog(@"[RTX5TCP] iOS in-process bridge ready on 127.0.0.1:18404");',
        '        return;',
        '      }',
        '    }',
        '    usleep(15000);',
        '  }',
        '  NSLog(@"[RTX5TCP] iOS bridge loaded in-process (continuing startup)");',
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
        '  s.version      = "1.0.0"',
        '  s.summary      = "RTX5 Native Encrypted Binary TCP Bridge for iOS"',
        '  s.homepage     = "https://rtx5.app"',
        '  s.license      = { :type => "Proprietary" }',
        '  s.authors      = { "RTX5" => "support@rtx5.app" }',
        '  s.platforms    = { :ios => "15.1" }',
        '  s.source       = { :path => "." }',
        '  s.source_files = "Rtx5BinaryTcpBridgeLoader.m"',
        '  s.vendored_libraries = "librtx5tcp.a"',
        '  s.frameworks   = "Foundation", "CoreFoundation", "Security"',
        '  s.user_target_xcconfig = {',
        '    "OTHER_LDFLAGS" => "$(inherited) -ObjC -Wl,-u,_Rtx5StartMobileBridge"',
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
  config = withIosBinaryTcpBridge(config);
  return config;
};
