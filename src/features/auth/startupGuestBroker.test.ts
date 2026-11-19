// ============================================================================
// FILE: src/features/auth/startupGuestBroker.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Tests automatic selection of a public guest market feed when the app
//   launches signed out. Verifies broker priority (preferring Orrnn), skipping
//   insecure or disabled servers, preserving any already-chosen broker, and
//   keeping the launch screen on Quotes rather than forcing a broker picker.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { parseBrokerDirectoryListingPayload } from '../../api/broker';
import { getPublicBrokerContext, setPublicBrokerContext } from '../../state/publicBrokerContext';
import { publicBrokerFixture } from '../../testFixtures/publicBroker';
import { resolveStartupGuestBroker } from './startupGuestBroker';

const server = (id: string) => {
  const result = parseBrokerDirectoryListingPayload([{
    id: 1, broker_id: id, broker_name: id, protocol: 'https',
    server: 'broker.example.com:443', server_ip: '198.18.0.1', server_port: 443, created_at: 1,
    server_url: 'https://broker.example.com',
    feed_wss_url: 'wss://broker.example.com/ws/feed',
    feed_status_https_url: 'https://broker.example.com/ws/feed/status',
  }]).selectableServers[0];

  assert.ok(result?.directory_source === 'v2_raw');
  return result;
};

// Check that startup selects the first valid verified feed when no preferred broker is listed
test('fresh Quotes startup can choose a verified guest feed without broker search', () => {
  const first = server('First');
  const second = server('Second');
  assert.ok(first);
  assert.equal(resolveStartupGuestBroker([first, second]), first);
});

// Check that startup prefers the default Orrnn broker over other directory entries
test('fresh Quotes startup prefers orrnn over yo4x and trivanta-markets', () => {
  const trivanta = server('trivanta-markets');
  const yo4x = server('yo4x');
  const orrnn = server('orrnn');
  assert.ok(trivanta && yo4x && orrnn);
  assert.equal(resolveStartupGuestBroker([trivanta, yo4x, orrnn]), orrnn);
});

// Check that insecure non-TLS, inactive, and bridge-only feeds are skipped during startup selection
test('guest startup skips insecure, disabled and unsupported feeds', () => {
  const valid = server('Supported');
  const disabled = { ...server('Disabled'), active: false };
  const bridge = { ...server('Bridge'), protocol_mode: 'bridge' };
  assert.equal(resolveStartupGuestBroker([
    { ...server('Insecure'), feed_wss_url: 'ws://broker.example.com/ws/feed' },
    disabled,
    bridge,
    valid,
  ]), valid);
});

// Check that an empty or unsupported broker list safely returns null without fabricating URLs
test('an empty or unsupported directory leaves Quotes open without inventing endpoints', () => {
  assert.equal(resolveStartupGuestBroker([]), null);
  const bridge = { ...server('Bridge'), protocol_mode: 'bridge' };
  assert.equal(resolveStartupGuestBroker([bridge]), null);
});

// Check that resolving a startup candidate is pure and does not overwrite an existing public context
test('resolving a startup feed does not change an existing broker context', () => {
  const existing = setPublicBrokerContext(publicBrokerFixture('Saved'));
  try {
    assert.equal(resolveStartupGuestBroker([server('Other')])?.broker_id, 'Other');
    assert.equal(getPublicBrokerContext(), existing);
  } finally {
    setPublicBrokerContext(null);
  }
});

// Verify source files land on Quotes at startup and open the broker picker only when explicitly requested
test('the launch route stays on Quotes and broker search requires an explicit request', () => {
  const index = readFileSync(resolve(process.cwd(), 'app/index.tsx'), 'utf8');
  const host = readFileSync(resolve(process.cwd(), 'src/features/auth/GuestFlowHost.tsx'), 'utf8');
  assert.match(index, /<Redirect href='\/quotes'/);
  assert.match(host, /\[brokerPickerVisible, setBrokerPickerVisible\] = useState\(false\)/);
  assert.match(host, /<Modal visible=\{brokerPickerVisible \|\| visible &&/);
  assert.doesNotMatch(host, /<Modal visible=\{!context\}/);
  assert.match(host, /if \(!isLoggedIn && !brokerPickerVisible && getAuthFlowState\(\).screen !== 'select-broker' && !startupBrokerSelectionAttempted.current\)/);
  assert.match(host, /const verified = createPublicBrokerContext\(selected\);[\s\S]*?startupBrokerSelectionAttempted.current = true;/);
  assert.match(host, /const changeBroker = \(\) => \{[\s\S]*?setBrokerPickerVisible\(true\)/);
  assert.match(host, /<ActionSheet visible=\{brokerPickerVisible\} onClose=\{closeBrokerPicker\}/);
});
