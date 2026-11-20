// ============================================================================
// FILE: src/utils/iosBridgeAndNetworkingContract.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Verifies all iOS networking, Expo Go proxy, ATS, native AppDelegate bridge
//   lifecycle, and Go Binary TCP bridge contracts so iOS achieves full parity
//   with Android across both Expo Go (tunnel/LAN) and standalone IPA builds.
//
// NOTE: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { normalizeBrokerLogoUrl } from '../features/settings/BrokersScreen/brokerDirectoryRows';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('app.json declares iOS 17+ ATS NSExceptionDomains, iOS 16.4 deploymentTarget, and SDK 58 valid schema', () => {
  const appJson = JSON.parse(readSource('app.json')) as {
    expo: {
      jsEngine?: unknown;
      splash?: unknown;
      newArchEnabled?: unknown;
      android?: { splash?: unknown };
      plugins?: Array<string | [string, Record<string, unknown>]>;
      ios: {
        infoPlist: {
          NSLocalNetworkUsageDescription?: string;
          NSAppTransportSecurity?: {
            NSAllowsArbitraryLoads?: boolean;
            NSAllowsLocalNetworking?: boolean;
            NSExceptionDomains?: Record<
              string,
              {
                NSExceptionAllowsInsecureHTTPLoads?: boolean;
                NSIncludesSubdomains?: boolean;
              }
            >;
          };
        };
      };
    };
  };

  const infoPlist = appJson.expo.ios.infoPlist;
  const ats = infoPlist.NSAppTransportSecurity;

  assert.ok(ats, 'NSAppTransportSecurity must be configured');
  assert.equal(ats.NSAllowsLocalNetworking, true);
  assert.equal(
    ats.NSAllowsArbitraryLoads,
    undefined,
    'NSAllowsArbitraryLoads should not be combined with NSAllowsLocalNetworking (ignored by iOS 10+ and flagged by App Review)',
  );
  assert.equal(ats.NSExceptionDomains?.['127.0.0.1']?.NSExceptionAllowsInsecureHTTPLoads, true);
  assert.equal(ats.NSExceptionDomains?.localhost?.NSExceptionAllowsInsecureHTTPLoads, true);
  assert.ok(
    typeof infoPlist.NSLocalNetworkUsageDescription === 'string' &&
      infoPlist.NSLocalNetworkUsageDescription.trim().length > 10,
    'NSLocalNetworkUsageDescription must explain local loopback bridge usage',
  );

  // Deprecated Expo SDK 58 schema properties must not be present
  assert.equal(appJson.expo.jsEngine, undefined);
  assert.equal(appJson.expo.splash, undefined);
  assert.equal(appJson.expo.newArchEnabled, undefined);
  assert.equal(appJson.expo.android?.splash, undefined);

  const buildProps = (appJson.expo.plugins ?? []).find(
    (entry): entry is [string, Record<string, unknown>] =>
      Array.isArray(entry) && entry[0] === 'expo-build-properties',
  );
  assert.ok(buildProps, 'expo-build-properties plugin must be configured');
  const iosProps = buildProps[1].ios as {
    deploymentTarget?: string;
    privacyManifestAggregationEnabled?: boolean;
  };
  assert.equal(iosProps?.deploymentTarget, '16.4');
  assert.equal(iosProps?.privacyManifestAggregationEnabled, true);
});

test('Expo Go dev bridge proxy initializes expo winter runtime before wrapping fetch and never hijacks standalone iOS builds', () => {
  const patchScript = readSource('scripts/patch-react-native-dev-middleware.js');
  const entryClassicPath = resolve(process.cwd(), 'node_modules/expo-router/entry-classic.js');

  assert.match(patchScript, /import 'expo';[\s\S]*installRtx5DevBridgeProxy\(\);/);
  assert.match(patchScript, /renderRootComponent\(BootstrapApp\);\s*wrapGlobalFetchForDevBridge\(\);/);
  assert.match(patchScript, /if \(!isExpoGoClient\) return;/);
  assert.doesNotMatch(patchScript, /if \(Platform\.OS !== 'ios' && !isExpoGoClient\) return;/);
  assert.match(patchScript, /\(\?:18404\|18414\)/);
  assert.match(patchScript, /__rtx5_\[a-z0-9_\]\+/);
  assert.match(patchScript, /Origin: http:\/\/127\.0\.0\.1:18404/);
  assert.match(patchScript, /"http:\/\/127\.0\.0\.1:18404"/);
  assert.match(patchScript, /globalThis\.__rtx5RewriteBridgeHttpUrl = rewriteHttp;/);

  if (existsSync(entryClassicPath)) {
    const entryClassic = readFileSync(entryClassicPath, 'utf8');
    const expoImportIdx = entryClassic.indexOf("import 'expo';");
    const proxyCallIdx = entryClassic.indexOf('installRtx5DevBridgeProxy();');
    const renderRootIdx = entryClassic.indexOf('renderRootComponent(BootstrapApp);');
    const postRenderWrapIdx = entryClassic.lastIndexOf('wrapGlobalFetchForDevBridge();');

    assert.ok(expoImportIdx >= 0, 'entry-classic.js must import expo before wrapping globalThis.fetch');
    assert.ok(proxyCallIdx > expoImportIdx, 'installRtx5DevBridgeProxy must run after import expo');
    assert.ok(postRenderWrapIdx > renderRootIdx, 'wrapGlobalFetchForDevBridge must re-verify fetch after renderRootComponent');
    assert.match(entryClassic, /if \(!isExpoGoClient\) return;/);
  }
});

test('normalizeBrokerLogoUrl rewrites loopback URLs only when Expo Go dev bridge rewriter is active', () => {
  const globalHolder = globalThis as unknown as {
    __rtx5RewriteBridgeHttpUrl?: (url: string) => string;
  };
  const previous = globalHolder.__rtx5RewriteBridgeHttpUrl;
  try {
    delete globalHolder.__rtx5RewriteBridgeHttpUrl;
    assert.equal(
      normalizeBrokerLogoUrl('http://127.0.0.1:18404/brand/terminal-icon.png'),
      'http://127.0.0.1:18404/brand/terminal-icon.png',
    );

    globalHolder.__rtx5RewriteBridgeHttpUrl = (url: string) =>
      url.replace(/^http:\/\/127\.0\.0\.1:18404/i, 'https://tunnel.on.expo.app');

    assert.equal(
      normalizeBrokerLogoUrl('http://127.0.0.1:18404/brand/terminal-icon.png'),
      'https://tunnel.on.expo.app/brand/terminal-icon.png',
    );
    assert.equal(
      normalizeBrokerLogoUrl('/brand/terminal-icon.png'),
      'https://tunnel.on.expo.app/brand/terminal-icon.png',
    );
  } finally {
    if (previous) {
      globalHolder.__rtx5RewriteBridgeHttpUrl = previous;
    } else {
      delete globalHolder.__rtx5RewriteBridgeHttpUrl;
    }
  }
});

test('withRtx5BinaryTcpBridge avoids Go calls in ObjC +load, targets iOS 16.4, tunes URLSession for burst trading, and detects Go edits', () => {
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');

  assert.match(pluginSource, /withAppDelegate/);
  assert.match(pluginSource, /withIosAppDelegateBridgeLauncher/);
  assert.match(pluginSource, /NSClassFromString\("Rtx5BinaryTcpBridgeLoader"\)/);
  assert.match(pluginSource, /UIApplicationWillEnterForegroundNotification/);
  assert.match(pluginSource, /UIApplicationDidBecomeActiveNotification/);
  assert.match(pluginSource, /Rtx5EnsureMobileBridgeActive/);
  assert.match(pluginSource, /HTTPMaximumConnectionsPerHost = 64/);
  assert.match(pluginSource, /config\.URLCache = nil;/);
  assert.match(pluginSource, /NSURLRequestReloadIgnoringLocalCacheData/);
  assert.match(pluginSource, /config\.waitsForConnectivity = NO;/);
  assert.match(pluginSource, /NSURLNetworkServiceTypeResponsiveData/);
  assert.match(pluginSource, /SO_NOSIGPIPE/);
  assert.match(pluginSource, /s\.platforms\s*=\s*\{ :ios => "16\.4" \}/);
  assert.match(pluginSource, /-miphoneos-version-min=16\.4/);
  assert.match(pluginSource, /apple-ios16\.4-simulator/);
  assert.match(pluginSource, /RCTSetCustomNSURLSessionConfigurationProvider/);
  assert.match(pluginSource, /EXFetchCustomExtension/);
  assert.match(pluginSource, /-newer "\$SCRIPT_DIR\/librtx5tcp\.a"/);
  assert.match(pluginSource, /RTX5_IOS_SIMULATOR/);
  assert.match(pluginSource, /-Wl,-u,_Rtx5EnsureMobileBridgeActive/);
  assert.match(pluginSource, /-Wl,-u,_OBJC_CLASS_\$_Rtx5BinaryTcpBridgeLoader/);

  // Extract the + (void)load implementation inside the generated ObjC loader and verify it never calls Go directly.
  const loadStart = pluginSource.indexOf("'+ (void)load {',");
  const loadEnd = pluginSource.indexOf("'+ (NSString *)bridgeDataDir {',", loadStart);
  assert.ok(loadStart > 0 && loadEnd > loadStart, 'ObjC +load section must exist');
  const loadBody = pluginSource.slice(loadStart, loadEnd);
  assert.doesNotMatch(loadBody, /Rtx5StartMobileBridge\(/);
  assert.doesNotMatch(loadBody, /Rtx5EnsureMobileBridgeActive\(/);
});

test('Go mobile bridge supports iOS NAT64 IPv6 dialing, self-healing listeners, foreground wakeup, and synchronized vendor files', () => {
  const pkgDir = resolve(process.cwd(), 'native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol');
  const vendorDir = resolve(process.cwd(), 'native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol');

  const pkgFiles = readdirSync(pkgDir).filter((f) => f.endsWith('.go')).sort();
  const vendorFiles = readdirSync(vendorDir).filter((f) => f.endsWith('.go')).sort();
  assert.deepEqual(pkgFiles, vendorFiles, 'pkg/ and vendor/ rtx5-tcp-protocol Go file lists must match');

  for (const file of pkgFiles) {
    assert.deepEqual(
      readFileSync(join(pkgDir, file)),
      readFileSync(join(vendorDir, file)),
      `vendor/rtx5-tcp-protocol/${file} must stay byte-identical to pkg/rtx5-tcp-protocol/${file}`,
    );
  }

  const dialIos = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_ios.go');
  assert.match(dialIos, /^\/\/go:build ios && cgo/m);
  assert.match(dialIos, /getaddrinfo\(host, port, &hints, &res\)/);
  assert.match(dialIos, /hints\.ai_family = AF_UNSPEC;/);
  assert.doesNotMatch(dialIos, /hints\.ai_flags\s*=\s*.*AI_NUMERICHOST/);

  const dialDefault = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_default.go');
  assert.match(dialDefault, /^\/\/go:build !\(ios && cgo\)/m);

  const cryptoTunnel = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/crypto_tunnel.go');
  assert.match(cryptoTunnel, /dialPlatformTCP\(addr, timeout\)/);
  assert.match(cryptoTunnel, /func \(t \*TunnelConn\) SetDeadline\(deadline time\.Time\) error/);

  const guardPosix = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/guard_posix.go');
  assert.match(guardPosix, /runtime\.GOOS == "ios" \|\| runtime\.GOOS == "android"/);

  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  assert.match(clientGo, /func EnsureMobileBridgeActive\(\) bool/);
  assert.match(clientGo, /serveLoopMobileListener\(/);
  assert.match(clientGo, /tc\.SetDeadline\(time\.Now\(\)\.Add\(dialTimeout\)\)/);
  assert.match(clientGo, /if c\.cfg\.Kind != KindMobile \{\s*addCandidate\("127\.0\.0\.1:9100"\)/);

  const iosBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/ios_bridge.go');
  assert.match(iosBridgeGo, /\/\/export Rtx5StartMobileBridge/);
  assert.match(iosBridgeGo, /\/\/export Rtx5EnsureMobileBridgeActive/);

  const muxSessionGo = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go');
  assert.match(muxSessionGo, /tc\.SetNoDelay\(true\)/);
  assert.match(muxSessionGo, /tc\.SetReadBuffer\(256 \* 1024\)/);
  assert.match(muxSessionGo, /tc\.SetWriteBuffer\(256 \* 1024\)/);

  const binaryOrderBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go');
  assert.match(binaryOrderBridgeGo, /SendBinaryOrderRaw\(payload, 30\*time\.Second\)/);
  assert.match(binaryOrderBridgeGo, /SendBinaryOrderRaw\(job\.rawPayload, 30\*time\.Second\)/);
  assert.match(binaryOrderBridgeGo, /strings\.EqualFold\(u\.Scheme, "ws"\)/);
});

test('iOS live feed, rapid burst trading, and trade close pipelines stay warm across inactive overlays and use Origin-safe WebSockets', () => {
  const binaryOrderClient = readSource('src/api/binaryTcpOrderClient.ts');
  assert.match(binaryOrderClient, /WS_CONNECT_TIMEOUT_MS\s*=\s*2_500/);
  assert.match(binaryOrderClient, /openBinaryOrderWebSocket/);
  assert.match(binaryOrderClient, /headers:\s*\{\s*origin:\s*''\s*\}/);

  const positionsApi = readSource('src/api/positions/index.ts');
  assert.match(positionsApi, /executeBinaryOrderFast/);
  assert.match(positionsApi, /buildBinaryOrderResponseBody/);
  assert.match(positionsApi, /resolveBinaryOrderHttpStatus/);

  const rootLayout = readSource('app/_layout.tsx');
  assert.match(rootLayout, /Platform\.OS === 'ios' && nextState === 'inactive'/);
  assert.match(rootLayout, /resetBinaryOrderFastLaneSocket\(\)/);
  assert.match(rootLayout, /prewarmBinaryOrderFastLane\(\)/);

  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  assert.match(quotesWs, /Platform\.OS === 'ios' && nextAppState === 'inactive'/);
  assert.match(quotesWs, /wasAppActive && this\.ws\?\.readyState === WebSocket\.OPEN/);

  const publicMarketWs = readSource('src/api/ws/orrnnDemoPublicMarketSocket.ts');
  assert.match(publicMarketWs, /Platform\.OS === 'ios' \? state !== 'background' : state === 'active'/);

  for (const socketFile of [
    'src/api/ws/BrokerRealtimeService.ts',
    'src/api/ws/accountSocket.ts',
    'src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts',
  ]) {
    const src = readSource(socketFile);
    assert.match(src, /createFeedWebSocket\(/, `${socketFile} must open WebSockets via Origin-safe createFeedWebSocket`);
  }
});
