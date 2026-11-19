// ============================================================================
// FILE: accountBrokerLabels.ts
//
// WHAT THIS FILE DOES (in simple words):
// It works out two texts that are shown on an account card:
// - brokerName = the company name of the broker
// - serverName = the name of the trading server
//
// The same information can live in several places (broker config, the broker
// list, the login session, the saved account). This file looks at all of them
// and picks the best one, in a fixed order.
//
// IMPORTANT: these texts are only for showing on screen. They never change
// which server the app really connects to.
// ============================================================================
//
// Types only: the shape of the broker config answer and of one row of the broker list.
import type { BrokerConfigResponse, BrokerServer } from '../../api/broker';

// Helper that tells if a server URL belongs to a given broker API address.
import { isBrokerServerUrlForApiBase } from '../../api/brokerRouting';

// Helper from accountCompanyName.ts: picks the company name, or makes one from the broker id.
import { resolveAccountCompanyName } from './accountCompanyName';

// ---- cleanLabel ------------------------------------------------------------
// Makes a text safe to show. Bad values become empty text.
const cleanLabel = (value?: string | null): string => {
  // Turn the value into text (a missing value becomes empty text) and trim the spaces.
  const label = String(value ?? '').trim();

  // If the text is only dashes ("-", "---") or the word "null" or "undefined",
  // treat it as empty. Otherwise keep the text.
  return /^(?:[-\u2013\u2014]+|null|undefined)$/i.test(label) ? '' : label;
};

// ---- resolveAccountBrokerLabels ---------------------------------------------
// The main function. It returns { brokerName, serverName }.
/** Display metadata only: these fallbacks never change account routing. */
export function resolveAccountBrokerLabels(input: {
  // brokerId = the id of this account's broker.
  brokerId: string;

  // serverUrl = the server address this account uses (optional).
  serverUrl?: string | null;

  // config = the broker config answer from the backend (optional). Only 3 fields are used.
  config?: Pick<BrokerConfigResponse, 'broker_id' | 'broker_name' | 'server_name'> | null;

  // directory = the list of all broker servers (optional).
  directory?: readonly BrokerServer[];

  // sessionServerName = server name kept in the current login session (optional).
  sessionServerName?: string | null;

  // savedServerName = server name kept with the saved account (optional).
  savedServerName?: string | null;
}): { brokerName: string | null; serverName: string | null } {
  // Clean the broker id.
  const brokerId = cleanLabel(input.brokerId);

  // A lower-case copy of the id, to compare ids without caring about capital letters.
  const identity = brokerId.toLowerCase();

  // The broker id written inside the config, cleaned and made lower-case.
  const configId = cleanLabel(input.config?.broker_id).toLowerCase();

  // Use the config only if it belongs to this same broker (or has no id at all).
  // A config of another broker is ignored.
  const config = !configId || configId === identity ? input.config : null;

  // From the broker list keep only the rows of this broker.
  const candidates = (input.directory ?? []).filter(
    (entry) => entry.broker_id.trim().toLowerCase() === identity,
  );

  // Pick the exact server row for this account.
  const selectedServer = input.serverUrl

    // We know the server URL: find the row whose address matches that URL.
    ? candidates.find((entry) =>
        isBrokerServerUrlForApiBase(input.serverUrl, entry.market_api_url || entry.server_url),
      )

    // We do not know the URL: use the row only when this broker has exactly ONE server.
    // With many servers we cannot guess, so the answer is "undefined".
    : candidates.length === 1 ? candidates[0] : undefined;

  // Broker name from the list: first try the chosen server row...
  const directoryName = cleanLabel(selectedServer?.broker_name)

    // ...if that is empty, take the first row of this broker that has a name.
    || candidates.map((entry) => cleanLabel(entry.broker_name)).find(Boolean);

  // Final broker name: config name first, then the list name.
  // If both are empty, a readable name is made from the broker id.
  const brokerName = resolveAccountCompanyName(
    cleanLabel(config?.broker_name) || directoryName,
    brokerId,
  );

  // Look at the session name and the saved name,
  // Older backfills stored broker_id as `server`; it is not a server name.
  const storedServer = [input.sessionServerName, input.savedServerName]

    // clean both,
    .map(cleanLabel)

    // and take the first one that is not empty and is not just the broker id.
    .find((label) => label && label.toLowerCase() !== identity);

  // serverHost will hold the host part of the server URL, like "broker.example:8443".
  let serverHost = '';

  // Try to read the URL. "new URL" throws an error when the text is not a real URL.
  try {
    const url = new URL(input.serverUrl ?? '');

    // Accept only normal web addresses (https or http) and keep the host part.
    if (url.protocol === 'https:' || url.protocol === 'http:') serverHost = url.host;
  } catch {
    // A missing URL leaves the available config/directory/saved label in charge.
  }

  // Final server name. Take the first one that is not empty, in this order:
  // 1. the server name from the config,
  const serverName = cleanLabel(config?.server_name)

    // 2. the server name of the chosen row in the broker list,
    || cleanLabel(selectedServer?.server)

    // 3. the name kept in the session or with the saved account,
    || storedServer

    // 4. the host part of the URL,
    || serverHost

    // 5. nothing was found: null.
    || null;

  // Give both texts back.
  return { brokerName, serverName };
}
