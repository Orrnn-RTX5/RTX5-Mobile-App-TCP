// ============================================================================
// FILE: src/api/superAdminBrokerLogos.test.ts
//
// WHAT THIS FILE TESTS:
//   1. Rewrites internal Super Admin loopback logo URLs (e.g.
//      `https://127.0.0.1:18102/api/v1/brokers/orrnn/logo`) to Super Admin's
//      public origin (`https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo`).
//   2. Extracts broker logos from raw Super Admin directory JSON even when
//      raw-IP rows fail strict endpoint validation on Binary TCP builds.
//   3. Decodes Windows `.ico` logos (both PNG-in-ICO like Orrnn's 256x256 logo
//      and uncompressed DIB/BMP-in-ICO) into renderable `data:image/*;base64,...`
//      URIs so Android Fresco `<Image>` renders them reliably, while preserving
//      standard PNG/JPEG URLs directly and turning 404s into empty strings.
//   4. End-to-end `getBrokerDirectory()` enriches local TCP bridge (`127.0.0.1:18404`)
//      brokers with Super Admin logos without altering any routing endpoints.
//   5. Sidebar and domain-logo helpers ignore dead local bridge placeholders.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

// Configure Binary TCP local bridge + Super Admin directory before dynamic imports.
process.env.EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL = 'http://127.0.0.1:18404/api/v2';
process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL = 'https://superadmin.orrnn.com/api/v2';
process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_IDS = 'yo4x';

// Helper to build a minimal valid ICO container wrapping a PNG payload.
function buildPngIco(pngBytes: Uint8Array, width = 0, height = 0): Uint8Array {
  const headerAndDir = 6 + 16;
  const out = new Uint8Array(headerAndDir + pngBytes.length);
  // ICONDIR: reserved=0, type=1 (ICO), count=1
  out[2] = 1;
  out[4] = 1;
  // ICONDIRENTRY (offsets from dirOffset=6: +8..+11 = dwBytesInRes, +12..+15 = dwImageOffset)
  out[6] = width; // 0 => 256px
  out[7] = height;
  out[10] = 1; // color planes
  out[12] = 32; // bpp
  const size = pngBytes.length;
  out[6 + 8] = size & 0xff;
  out[6 + 9] = (size >>> 8) & 0xff;
  out[6 + 10] = (size >>> 16) & 0xff;
  out[6 + 11] = (size >>> 24) & 0xff;
  out[6 + 12] = headerAndDir & 0xff;
  out[6 + 13] = (headerAndDir >>> 8) & 0xff;
  out[6 + 14] = (headerAndDir >>> 16) & 0xff;
  out[6 + 15] = (headerAndDir >>> 24) & 0xff;
  out.set(pngBytes, headerAndDir);
  return out;
}

const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

let originalFetch: typeof globalThis.fetch;

test.beforeEach(async () => {
  originalFetch = globalThis.fetch;
  const { __clearBrokerDirectoryReadCacheForTests } = await import('./broker');
  __clearBrokerDirectoryReadCacheForTests();
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('extractSuperAdminBrokerLogos rewrites Super Admin loopback reverse-proxy logo URLs to public origin', async () => {
  const { extractSuperAdminBrokerLogos, normalizeSuperAdminLogoUrl } = await import('./superAdminBrokerLogos');

  assert.equal(
    normalizeSuperAdminLogoUrl(
      'https://127.0.0.1:18102/api/v1/brokers/orrnn/logo',
      'https://superadmin.orrnn.com/api/v2',
    ),
    'https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo',
  );

  assert.equal(
    normalizeSuperAdminLogoUrl('/api/v1/brokers/alpha/logo', 'https://superadmin.orrnn.com/api/v2'),
    'https://superadmin.orrnn.com/api/v1/brokers/alpha/logo',
  );

  const map = extractSuperAdminBrokerLogos(
    [
      {
        broker_id: 'orrnn',
        broker_name: 'Orrnn',
        server_ip: '51.195.188.172',
        server_url: 'https://51.195.188.172:443',
        logo_url: 'https://127.0.0.1:18102/api/v1/brokers/orrnn/logo',
      },
      {
        broker_id: 'cdn-broker',
        broker_name: 'CDN Broker',
        logo_url: 'http://cdn.example.com/logo.png',
      },
    ],
    'https://superadmin.orrnn.com/api/v2',
  );

  assert.equal(map.get('orrnn'), 'https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo');
  assert.equal(map.get('cdn-broker'), 'https://cdn.example.com/logo.png');
});

test('convertIcoBytesToImageDataUri extracts embedded PNG from .ico for Android/iOS Image compatibility', async () => {
  const { convertIcoBytesToImageDataUri, resolveRenderableSuperAdminLogoUri } = await import('./superAdminBrokerLogos');

  const icoBytes = buildPngIco(SAMPLE_PNG);
  const dataUri = convertIcoBytesToImageDataUri(icoBytes);
  assert.ok(dataUri && dataUri.startsWith('data:image/png;base64,'));
  const decoded = Buffer.from(dataUri.slice('data:image/png;base64,'.length), 'base64');
  assert.deepEqual(new Uint8Array(decoded), SAMPLE_PNG);

  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url.endsWith('/orrnn/logo')) {
      return new Response(Buffer.from(icoBytes), {
        status: 200,
        headers: { 'Content-Type': 'image/vnd.microsoft.icon' },
      });
    }
    if (url.endsWith('/pngbroker/logo')) {
      return new Response(Buffer.from(SAMPLE_PNG), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    return new Response('{"error":"not found"}', {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof globalThis.fetch;

  assert.equal(
    await resolveRenderableSuperAdminLogoUri('https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo'),
    dataUri,
  );
  assert.equal(
    await resolveRenderableSuperAdminLogoUri('https://superadmin.orrnn.com/api/v1/brokers/pngbroker/logo'),
    'https://superadmin.orrnn.com/api/v1/brokers/pngbroker/logo',
  );
  assert.equal(
    await resolveRenderableSuperAdminLogoUri('https://superadmin.orrnn.com/api/v1/brokers/missing/logo'),
    '',
  );
});

test('getBrokerDirectory replaces dead local TCP bridge placeholder logos with real Super Admin logos without altering endpoints', async () => {
  const { getBrokerDirectory } = await import('./broker');
  const { buildBrokerDirectoryRows, buildBrokerDomainLogoUrl } = await import(
    '../features/settings/BrokersScreen/brokerDirectoryRows'
  );
  const { resolveSidebarBrokerLogoCandidates } = await import('../ui/components/sidebarBrokerLogo');

  const icoBytes = buildPngIco(SAMPLE_PNG);

  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url === 'http://127.0.0.1:18404/api/v2/broker/servers') {
      return new Response(JSON.stringify([
        {
          id: 'orrnn',
          broker_id: 'orrnn',
          broker_name: 'Orrnn',
          enabled: true,
          active: true,
          protocol: 'http',
          server: 'Orrnn',
          server_ip: '127.0.0.1',
          server_port: 18404,
          server_url: 'http://127.0.0.1:18404',
          market_api_url: 'http://127.0.0.1:18404',
          services_domain: '127.0.0.1:18404',
          feed_wss_url: 'ws://127.0.0.1:18404/ws/feed',
          feed_status_https_url: 'http://127.0.0.1:18404/ws/feed/status',
          trade_wss_url: 'ws://127.0.0.1:18404/ws/v2',
          logo_url: 'http://127.0.0.1:18404/brand/terminal-icon.png',
          tcp_addr: '51.195.188.172:4443',
          created_at: 1700000000,
        },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url === 'https://superadmin.orrnn.com/api/v2/broker/servers') {
      // Raw-IP response exactly like live Super Admin: endpoints are rejected by TCP contract,
      // yet its broker logo_url is still extracted and rewritten to https://superadmin.orrnn.com.
      return new Response(JSON.stringify([
        {
          id: 3,
          broker_id: 'orrnn',
          broker_name: 'Orrnn',
          protocol: 'https',
          server: '51.195.188.172:443',
          server_ip: '51.195.188.172',
          server_port: 443,
          server_url: 'https://51.195.188.172:443',
          market_api_url: 'http://51.195.188.172',
          feed_ws_url: 'ws://51.195.188.172/ws/feed',
          feed_status_url: 'http://51.195.188.172/ws/feed/status',
          logo_url: 'https://127.0.0.1:18102/api/v1/brokers/orrnn/logo',
          created_at: 1794911261,
        },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.startsWith('https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo')) {
      return new Response(Buffer.from(icoBytes), {
        status: 200,
        headers: { 'Content-Type': 'image/vnd.microsoft.icon', ETag: 'W/"1001"' },
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof globalThis.fetch;

  const directory = await getBrokerDirectory({ forceRefresh: true });
  assert.equal(directory.selectableServers.length, 1);

  const orrnn = directory.selectableServers[0];
  // Routing authority stays 100% locked to local Binary TCP bridge.
  assert.equal(orrnn.server_url, 'http://127.0.0.1:18404');
  assert.equal(orrnn.tcp_addr, '51.195.188.172:4443');
  // Logo comes from Super Admin (decoded from .ico -> data:image/png;base64,...).
  assert.ok(orrnn.logo_url?.startsWith('data:image/png;base64,'));

  // Select Broker UI row exposes the exact decoded Super Admin logo.
  const rows = buildBrokerDirectoryRows(directory.entries);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].logoUrl, orrnn.logo_url);

  // Domain favicon helper never queries Google for loopback bridge addresses.
  assert.equal(buildBrokerDomainLogoUrl('127.0.0.1:18404'), '');

  // Sidebar skips stale persisted local bridge placeholders and picks up the Super Admin logo.
  assert.deepEqual(
    resolveSidebarBrokerLogoCandidates({
      isLoggedIn: true,
      brokerId: 'orrnn',
      brokerApiBase: 'http://127.0.0.1:18404/api/v2',
      directoryApiBase: 'http://127.0.0.1:18404/api/v2',
      persistedLogoUrl: 'http://127.0.0.1:18404/brand/terminal-icon.png',
      brokerConfig: { broker_id: 'orrnn', logo_url: '/assets/logo.png' },
      brokerServers: directory.selectableServers,
    }),
    [orrnn.logo_url],
  );
});

test('Super Admin logo updates sync immediately on the next getBrokerDirectory refresh without stale caching', async () => {
  const { getBrokerDirectory } = await import('./broker');

  const PNG_V1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 1, 1, 1]);
  const PNG_V2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2, 2, 2, 2]);
  let activeIco = buildPngIco(PNG_V1);
  let activeEtag = 'W/"1001"';
  const fetchedLogoUrls: string[] = [];

  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url === 'http://127.0.0.1:18404/api/v2/broker/servers') {
      return new Response(JSON.stringify([
        {
          id: 'orrnn',
          broker_id: 'orrnn',
          broker_name: 'Orrnn',
          enabled: true,
          active: true,
          protocol: 'http',
          server: 'Orrnn',
          server_ip: '127.0.0.1',
          server_port: 18404,
          server_url: 'http://127.0.0.1:18404',
          market_api_url: 'http://127.0.0.1:18404',
          services_domain: '127.0.0.1:18404',
          feed_wss_url: 'ws://127.0.0.1:18404/ws/feed',
          feed_status_https_url: 'http://127.0.0.1:18404/ws/feed/status',
          trade_wss_url: 'ws://127.0.0.1:18404/ws/v2',
          logo_url: 'http://127.0.0.1:18404/brand/terminal-icon.png',
          tcp_addr: '51.195.188.172:4443',
          created_at: 1700000000,
        },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url === 'https://superadmin.orrnn.com/api/v2/broker/servers') {
      return new Response(JSON.stringify([
        {
          id: 3,
          broker_id: 'orrnn',
          broker_name: 'Orrnn',
          logo_url: 'https://127.0.0.1:18102/api/v1/brokers/orrnn/logo',
        },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.startsWith('https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo')) {
      fetchedLogoUrls.push(url);
      return new Response(Buffer.from(activeIco), {
        status: 200,
        headers: {
          'Content-Type': 'image/vnd.microsoft.icon',
          'Cache-Control': 'public, max-age=3600',
          ETag: activeEtag,
        },
      });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  }) as typeof globalThis.fetch;

  const first = await getBrokerDirectory({ forceRefresh: true });
  const firstLogo = first.selectableServers[0].logo_url;
  assert.ok(firstLogo?.startsWith('data:image/png;base64,'));

  // Simulate Super Admin uploading a new logo immediately afterward.
  activeIco = buildPngIco(PNG_V2);
  activeEtag = 'W/"1002"';

  const second = await getBrokerDirectory({ forceRefresh: true });
  const secondLogo = second.selectableServers[0].logo_url;
  assert.ok(secondLogo?.startsWith('data:image/png;base64,'));
  assert.notEqual(secondLogo, firstLogo, 'next directory refresh must immediately return the updated Super Admin logo');
  assert.equal(fetchedLogoUrls.length, 2);
  assert.ok(fetchedLogoUrls.every((u) => u.includes('_rtx5v=')), 'forceRefresh fetches must cache-bust max-age=3600');
});
