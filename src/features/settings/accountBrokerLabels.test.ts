// ============================================================================
// TEST FILE for accountBrokerLabels.ts
//
// It checks that resolveAccountBrokerLabels picks the right broker name and
// server name in many situations (config missing, old saved data, many
// servers, data that belongs to another broker, no data at all).
//
// assert.deepEqual(a, b) = the two objects must have the same content.
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// Node's test function.
import test from 'node:test';

// Type only: the shape of one row of the broker list.
import type { BrokerServer } from '../../api/broker';

// The function that we want to test.
import { resolveAccountBrokerLabels } from './accountBrokerLabels';

// Helper that builds one fake broker-list row for the tests.
// "overrides" lets a test change only the fields it cares about.
const server = (overrides: Partial<BrokerServer> = {}): BrokerServer => ({
  // Default fake values: broker "orrnn", company "ORRNN", server "RTX5-Live".
  id: 1, broker_id: 'orrnn', broker_name: 'ORRNN', server: 'RTX5-Live',
  server_url: 'https://orrnn.example', protocol: 'https', region: '',

  // "...overrides" comes last, so the values given by the test win.
  server_ip: '', server_port: 443, created_at: 0, ...overrides,
});

// TEST 1: no broker config. The name and server must come from the broker list.
test('missing broker config uses the selected directory company and server', () => {
  assert.deepEqual(resolveAccountBrokerLabels({
    // The server URL ends with /api/v2 but must still match the list row.
    brokerId: 'orrnn', serverUrl: 'https://orrnn.example/api/v2', directory: [server()],

  // Expected result.
  }), { brokerName: 'ORRNN', serverName: 'RTX5-Live' });
});

// TEST 2: a config for the same broker wins over the list and over old saved names.
test('matching broker config wins over cached display metadata', () => {
  assert.deepEqual(resolveAccountBrokerLabels({
    // The saved name "Old server" must be ignored.
    brokerId: 'orrnn', directory: [server()], savedServerName: 'Old server',

    // The config id "ORRNN" equals "orrnn" (capital letters do not matter).
    config: { broker_id: 'ORRNN', broker_name: 'ORRNN Markets', server_name: 'ORRNN-Demo' },

  // Expected: both texts come from the config.
  }), { brokerName: 'ORRNN Markets', serverName: 'ORRNN-Demo' });
});

// TEST 3: empty or "---" values in the config are skipped.
test('blank and placeholder config values keep the saved session server available', () => {
  assert.deepEqual(resolveAccountBrokerLabels({
    brokerId: 'orrnn', serverUrl: 'https://orrnn.example',

    // broker_name is "---" and server_name is only spaces: both count as empty.
    config: { broker_id: 'orrnn', broker_name: '---', server_name: '  ' },

    // The session name has spaces around it; they must be trimmed.
    sessionServerName: ' RTX5-Live ', savedServerName: 'Old server',

  // Company falls back to the readable id "Orrnn". Server comes from the session.
  }), { brokerName: 'Orrnn', serverName: 'RTX5-Live' });
});

// TEST 4: old data stored the broker id in the server field by mistake.
// That value must be skipped and the next name must be used.
test('an old broker-id backfill cannot hide the saved server name', () => {
  assert.equal(resolveAccountBrokerLabels({
    // The session "server" is just the broker id, so the saved name is used.
    brokerId: 'orrnn', sessionServerName: 'orrnn', savedServerName: 'RTX5-Live',
  }).serverName, 'RTX5-Live');
});

// TEST 5: one broker with two servers.
test('server selection respects the selected endpoint when a broker has multiple servers', () => {
  // Build a list with two rows: the default one and a Demo one.
  const directory = [server(), server({ server: 'RTX5-Demo', server_url: 'https://demo.example' })];

  // With the demo URL, the Demo row must be chosen.
  assert.equal(resolveAccountBrokerLabels({
    brokerId: 'orrnn', serverUrl: 'https://demo.example', directory,
  }).serverName, 'RTX5-Demo');

  // With no URL we cannot know which server, so the answer is null.
  assert.equal(resolveAccountBrokerLabels({ brokerId: 'orrnn', directory }).serverName, null);
});

// TEST 6: data that belongs to another broker must never be used.
test('another broker or server cannot supply active-account labels', () => {
  assert.deepEqual(resolveAccountBrokerLabels({
    // This URL is not in the broker list.
    brokerId: 'orrnn', serverUrl: 'https://selected.example:8443/api/v2',

    // The list has our broker and also a row of another broker.
    directory: [server(), server({ broker_id: 'other', broker_name: 'Other Broker' })],

    // The config belongs to the other broker, so it must be ignored.
    config: { broker_id: 'other', broker_name: 'Other Broker', server_name: 'Other-Live' },

  // Company comes from our own row. Server falls back to the host of the URL.
  }), { brokerName: 'ORRNN', serverName: 'selected.example:8443' });
});

// TEST 7: nothing is known. Both answers are null. Nothing is invented.
test('no available metadata stays unavailable rather than inventing a company or server', () => {
  assert.deepEqual(resolveAccountBrokerLabels({ brokerId: '' }), {
    brokerName: null, serverName: null,
  });
});
