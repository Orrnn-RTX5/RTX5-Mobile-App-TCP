// ============================================================================
// FILE: src/ui/components/sidebarBrokerLogo.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for building the ordered list of safe broker logo image URLs
//   shown in the Sidebar drawer. Verifies HTTPS upgrading, relative-path
//   resolution against directory vs broker origins, deduplication, cross-broker
//   isolation on logout/switch, and blocking unsafe URL schemes.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSidebarBrokerLogoCandidates } from './sidebarBrokerLogo';

const active = { isLoggedIn: true, brokerId: 'broker-a', brokerApiBase: 'https://services.broker-a.com/api/v2' };

// Checks that broker config and cached directory logos populate candidates when no saved logo exists
test('login without saved branding uses the matching broker configuration or cached directory logo', () => {
  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active,
    brokerConfig: { broker_id: 'broker-a', logo_url: '/images/logo.png' },
    brokerServers: [{ broker_id: 'broker-a', logo_url: 'https://cdn.broker-a.com/logo.png' }],
  }), ['https://services.broker-a.com/images/logo.png', 'https://cdn.broker-a.com/logo.png']);

  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active,
    brokerServers: [{ broker_id: 'broker-a', logo_url: 'https://cdn.broker-a.com/logo.png' }],
  }), ['https://cdn.broker-a.com/logo.png']);
});

// Checks that insecure HTTP and protocol-relative ("//...") logo links are upgraded to clean HTTPS URLs
test('saved HTTP and protocol-relative images become absolute HTTPS sources', () => {
  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active, persistedLogoUrl: ' http://cdn.broker-a.com/logo.png ',
    brokerConfig: { broker_id: 'broker-a', logo_url: '//cdn.broker-a.com/config.png' },
  }), ['https://cdn.broker-a.com/logo.png', 'https://cdn.broker-a.com/config.png']);
});

// Checks that relative paths resolve against the directory origin for persisted links and broker origin for config links
test('directory paths use the configured directory origin while config paths use the broker origin', () => {
  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active, directoryApiBase: 'https://directory.example.com/api/v2',
    persistedLogoUrl: '/uploads/a.png',
    brokerConfig: { broker_id: 'broker-a', logo_url: '/uploads/config.png' },
  }), ['https://directory.example.com/uploads/a.png', 'https://services.broker-a.com/uploads/config.png']);
});

// Checks that fallback logo URLs stay ordered and duplicate URLs are stripped out
test('unavailable saved images have distinct fallback sources and duplicate URLs are removed', () => {
  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active, persistedLogoUrl: 'https://cdn.broker-a.com/old.png',
    brokerConfig: { broker_id: 'broker-a', logo_url: 'https://cdn.broker-a.com/new.png' },
    brokerServers: [{ broker_id: 'broker-a', logo_url: 'https://cdn.broker-a.com/new.png' }],
  }), ['https://cdn.broker-a.com/old.png', 'https://cdn.broker-a.com/new.png']);
});

// Checks that mismatched broker IDs or logged-out states never display stale logos from another broker
test('logout and account switches cannot display another broker branding', () => {
  const branding = {
    brokerConfig: { broker_id: 'broker-b', logo_url: 'https://cdn.broker-b.com/logo.png' },
    brokerServers: [{ broker_id: 'broker-b', logo_url: 'https://cdn.broker-b.com/logo.png' }],
  };

  assert.deepEqual(resolveSidebarBrokerLogoCandidates({ ...active, ...branding }), []);
  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active, isLoggedIn: false, persistedLogoUrl: 'https://cdn.broker-a.com/logo.png',
  }), []);

  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active, brokerId: ' BROKER-A ',
    brokerConfig: { broker_id: 'broker-a', logo_url: 'https://cdn.broker-a.com/logo.png' },
  }), ['https://cdn.broker-a.com/logo.png']);
});

// Checks that dangerous URI schemes and relative paths without a base origin are dropped before reaching native Image
test('invalid image schemes and unresolved relative URLs do not reach the native image loader', () => {
  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active, persistedLogoUrl: 'javascript:alert(1)',
    brokerConfig: { broker_id: 'broker-a', logo_url: 'file:///private/photo.png' },
  }), []);

  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    isLoggedIn: true, brokerId: 'broker-a', persistedLogoUrl: '/uploads/a.png',
  }), []);
});

// Checks that a broker config without a usable broker_id (platform-default fallback) never crashes
// and never overwrites the saved or directory logo with the platform default logo
test('broker config with missing or empty broker_id is skipped without throwing', () => {
  for (const brokerConfig of [
    { logo_url: 'https://platform.example.com/default.png' },
    { broker_id: null, logo_url: 'https://platform.example.com/default.png' },
    { broker_id: '', logo_url: 'https://platform.example.com/default.png' },
    { broker_id: '   ', logo_url: 'https://platform.example.com/default.png' },
    null,
  ]) {
    assert.deepEqual(resolveSidebarBrokerLogoCandidates({
      ...active,
      persistedLogoUrl: 'https://cdn.broker-a.com/saved.png',
      brokerConfig,
      brokerServers: [{ broker_id: 'broker-a', logo_url: 'https://cdn.broker-a.com/directory.png' }],
    }), ['https://cdn.broker-a.com/saved.png', 'https://cdn.broker-a.com/directory.png']);
  }
});

// Checks that non-string broker_id values in config or directory rows are ignored instead of throwing on .trim()
test('non-string broker_id values in branding never crash the resolver', () => {
  for (const badId of [123, true, {}, ['broker-a']]) {
    assert.deepEqual(resolveSidebarBrokerLogoCandidates({
      ...active,
      brokerConfig: { broker_id: badId as unknown as string, logo_url: 'https://cdn.broker-a.com/config.png' },
      brokerServers: [{ broker_id: badId as unknown as string, logo_url: 'https://cdn.broker-a.com/directory.png' }],
    }), []);
  }
});

// Checks that directory rows missing broker_id, or null/undefined rows, are skipped while a valid row still matches
test('partial directory rows are skipped and a later valid row still provides the logo', () => {
  assert.deepEqual(resolveSidebarBrokerLogoCandidates({
    ...active,
    brokerServers: [
      { logo_url: 'https://cdn.example.com/no-id.png' },
      null,
      undefined,
      { broker_id: null, logo_url: 'https://cdn.example.com/null-id.png' },
      { broker_id: ' BROKER-A ', logo_url: 'https://cdn.broker-a.com/directory.png' },
    ],
  }), ['https://cdn.broker-a.com/directory.png']);
});

// Checks that a missing or empty active brokerId shows no broker logo and never throws
test('missing active brokerId yields no candidates without throwing', () => {
  for (const brokerId of [undefined, null, '', '   ']) {
    assert.deepEqual(resolveSidebarBrokerLogoCandidates({
      isLoggedIn: true,
      brokerId,
      persistedLogoUrl: 'https://cdn.broker-a.com/saved.png',
      brokerConfig: { broker_id: 'broker-a', logo_url: 'https://cdn.broker-a.com/config.png' },
    }), []);
  }
});
