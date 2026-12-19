// =============================================================================
// FILE: src/features/settings/BrokersScreen/brokerDirectoryRows.ts
//
// WHAT THIS FILE DOES (in simple words):
// Turns raw broker directory data from the backend API into clean, ready-to-
// display row objects shared by both BrokersScreen and BrokersLaunchShell.
//
// KEY PARTS:
// - buildBrokerDirectoryRows: Validates each broker's server URLs and splits
//   entries into either `selectable: true` (ready to connect) or `selectable:
//   false` (name shown, connection setup pending), while removing duplicates.
// - resolveBrokerLogoUrl / normalizeBrokerLogoUrl / buildBrokerDomainLogoUrl:
//   Finds and upgrades broker logo URLs to HTTPS (keeping localhost HTTP in dev)
//   or builds a Google favicon URL from the broker's domain as a fallback.
// - formatBrokerInitials: Builds 2-letter avatar initials (e.g., "BR") when no
//   logo image is available.
// - sortBrokerDirectoryRows: Pins featured brokers (like "MetaQuotes Ltd.") to
//   the top and sorts the rest alphabetically.
// =============================================================================

import type { BrokerDirectoryEntry, BrokerServer } from '../../../api/broker';
import {
  PUBLIC_BROKER_DIRECTORY_BASE_URL,
  isBrokerServerUrlForApiBase,
  normalizeBrokerServerUrl,
  resolveBrokerEndpointSet,
} from '../../../api/brokerRouting';

// Featured broker names always pinned to the top of the directory list.
const PINNED_BROKER_NAMES = ['MetaQuotes Ltd.'];

// Shared base fields for every row displayed in the Brokers list and launch cover.
type BrokerDirectoryRowBase = {
  id: string;
  brokerId: string;
  name: string;
  server: string;
  logoUrl: string;
  region: string;
  protocol: string;
};

// A broker row whose connection URLs passed validation and can be tapped to log in.
export type SelectableBrokerDirectoryRow = BrokerDirectoryRowBase & {
  selectable: true;
  serverUrl: string;
  feedStatusUrl: string;
  domain: string;
};

// A broker row whose name is visible in the directory, but connection endpoints are not ready yet.
export type IdentityOnlyBrokerDirectoryRow = BrokerDirectoryRowBase & {
  selectable: false;
  serverUrl: '';
  feedStatusUrl: '';
  logoUrl: '';
  region: '';
  protocol: '';
  domain?: never;
};

export type BrokerDirectoryRow =
  | SelectableBrokerDirectoryRow
  | IdentityOnlyBrokerDirectoryRow;

// Candidate JSON property names where different backend versions may store a broker's logo URL.
const BROKER_LOGO_KEYS = [
  'logo_url',
  'logoUrl',
  'logo',
  'logo_path',
  'logoPath',
  'image_url',
  'imageUrl',
  'icon_url',
  'iconUrl',
  'brand_logo_url',
  'brandLogoUrl',
] as const;

// Nested sub-objects inside a broker payload that may also hold branding/logo fields.
const BROKER_LOGO_NESTED_KEYS = [
  'brand',
  'branding',
  'config',
  'theme',
] as const;

// Origin (scheme + host) of the public broker directory, used to resolve relative logo paths like "/logos/x.png".
const PUBLIC_BROKER_DIRECTORY_ORIGIN = (() => {
  try {
    return new URL(PUBLIC_BROKER_DIRECTORY_BASE_URL).origin;
  } catch {
    return PUBLIC_BROKER_DIRECTORY_BASE_URL.replace(/\/api\/v\d+\/?$/i, '');
  }
})();

// Safely extracts a trimmed string from an untyped JSON field.
function getLogoValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

// Type guard narrowing an unknown value to a plain key-value object.
function asUnknownRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

// Extracts a clean lowercase domain or local dev host:port from a broker URL or hostname.
export function resolveBrokerDomain(value: string): string | undefined {
  const raw = String(value ?? '').trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw.includes('://') ? raw : `https://${raw}`);
    const hostname = parsed.hostname.trim().replace(/\.$/, '').toLowerCase();
    if (hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '10.0.2.2') {
      return parsed.host.toLowerCase();
    }

    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && hostname.includes('.')
      ? hostname
      : undefined;
  } catch {
    return undefined;
  }
}

// Rewrites loopback bridge HTTP URLs when running inside Expo Go over LAN/tunnel
// so native <Image> components (which bypass JS fetch) can load broker logos on iOS.
function rewriteLoopbackImageUrlForDevProxy(url: string): string {
  const rewriter = (
    globalThis as unknown as { __rtx5RewriteBridgeHttpUrl?: (value: string) => string }
  ).__rtx5RewriteBridgeHttpUrl;
  return typeof rewriter === 'function' ? rewriter(url) : url;
}

// Turns a raw, relative, or protocol-relative logo URL into a usable HTTPS URL
// (preserving plain HTTP only for local development hosts like localhost).
export function normalizeBrokerLogoUrl(logoUrl?: string | null) {
  const raw = String(logoUrl ?? '').trim();
  if (!raw) return '';
  if (/^data:image\//i.test(raw)) return raw;
  if (/^\/\//.test(raw)) return `https:${raw}`;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      if (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '10.0.2.2') {
        return rewriteLoopbackImageUrlForDevProxy(u.toString());
      }
    } catch {
      // ignore
    }

    return raw.replace(/^http:\/\//i, 'https://');
  }

  try {
    const base = raw.startsWith('/')
      ? `${PUBLIC_BROKER_DIRECTORY_ORIGIN}/`
      : `${PUBLIC_BROKER_DIRECTORY_BASE_URL.replace(/\/+$/, '')}/`;

    const resolved = new URL(raw, base);
    if (resolved.hostname === '127.0.0.1' || resolved.hostname === 'localhost' || resolved.hostname === '10.0.2.2') {
      return rewriteLoopbackImageUrlForDevProxy(resolved.toString());
    }

    return resolved.toString().replace(/^http:\/\//i, 'https://');
  } catch {
    return raw;
  }
}

// Searches common top-level and nested branding fields on a BrokerServer payload
// to find the first valid logo URL.
export function resolveBrokerLogoUrl(broker: BrokerServer) {
  const record = broker as unknown as Record<string, unknown>;

  for (const key of BROKER_LOGO_KEYS) {
    const directLogo = normalizeBrokerLogoUrl(getLogoValue(record[key]));
    if (directLogo) return directLogo;
  }

  for (const key of BROKER_LOGO_NESTED_KEYS) {
    const nested = asUnknownRecord(record[key]);
    if (!nested) continue;
    for (const logoKey of BROKER_LOGO_KEYS) {
      const nestedLogo = normalizeBrokerLogoUrl(getLogoValue(nested[logoKey]));
      if (nestedLogo) return nestedLogo;
    }
  }

  return '';
}

// Builds a fallback 128px favicon URL from a broker's domain name.
export function buildBrokerDomainLogoUrl(domain?: string) {
  const cleanDomain = String(domain ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const hostOnly = cleanDomain.replace(/:\d+$/, '').toLowerCase();
  if (
    !cleanDomain ||
    hostOnly === '127.0.0.1' ||
    hostOnly === 'localhost' ||
    hostOnly === '10.0.2.2' ||
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostOnly)
  ) {
    return '';
  }

  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=128`;
}

// Returns up to 2 uppercase initials from a broker name (falling back to "BR").
export function formatBrokerInitials(name: string) {
  const words = name
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const initials = words.slice(0, 2).map((word) => word.charAt(0)).join('').toUpperCase();
  return initials || 'BR';
}

// Checks whether a server label is just a raw IP address or bare domain/host rather than a friendly name.
function isRawNetworkEndpoint(value: string) {
  const host = value
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .split('/')[0];

  return (
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(host) ||
    /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(host)
  );
}

// Removes trailing parenthesized IP/port text such as "(192.168.1.1:443)" from server display labels.
function stripNetworkEndpointSuffix(value: string) {
  return value
    .replace(/\s*\((?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\)\s*/g, '')
    .replace(/\s*\([^)]*:\d+\)\s*/g, '')
    .trim();
}

// Picks the cleanest human-readable server name, falling back to the broker's company name if only a raw host is present.
function formatVisibleServerName(broker: BrokerServer) {
  const baseName = stripNetworkEndpointSuffix(broker.broker_name?.trim() || broker.broker_id);
  const displayServer = stripNetworkEndpointSuffix(broker.display_server?.trim() || '');
  if (displayServer && !isRawNetworkEndpoint(displayServer)) {
    return displayServer;
  }

  const server = stripNetworkEndpointSuffix(broker.server?.trim() || '');
  if (!server || isRawNetworkEndpoint(server)) {
    return baseName;
  }

  return server;
}

// Converts raw directory entries into deduplicated selectable or locked UI rows.
export function buildBrokerDirectoryRows(
  entries?: readonly BrokerDirectoryEntry[],
): BrokerDirectoryRow[] {
  const rowsByBrokerId = new Map<string, BrokerDirectoryRow>();
  const selectableBrokerKeys = new Set<string>();

  for (const entry of entries ?? []) {
    let row: BrokerDirectoryRow;

    // Approved / v2 entries are validated for complete endpoints before becoming selectable rows.
    if (entry.kind === 'approved' || entry.kind === 'v2_server') {
      const broker = entry.server;
      const resolution = resolveBrokerEndpointSet(broker);
      const exactServerUrl = normalizeBrokerServerUrl(broker.server_url);

      // Handoff: selectable rows keep exact directory server_url (service root).
      // REST apiBase is {server_url}/api/v2 and must match that root.
      if (resolution.ok && isBrokerServerUrlForApiBase(exactServerUrl, resolution.endpoints.apiBase)) {
        row = {
          id: `srv-${broker.id ?? broker.broker_id}`,
          brokerId: resolution.endpoints.brokerId,
          name: broker.broker_name,
          server: formatVisibleServerName(broker),
          selectable: true,
          serverUrl: exactServerUrl,
          feedStatusUrl: resolution.endpoints.feedStatusUrl,
          logoUrl: resolveBrokerLogoUrl(broker),
          region: broker.region,
          protocol: broker.protocol,
          domain: resolution.endpoints.servicesDomain,
        };
      } else {
        // A malformed runtime value must never gain authority merely because
        // its discriminator says "approved". Preserve identity only.
        row = {
          id: `srv-${broker.id ?? broker.broker_id}`,
          brokerId: broker.broker_id,
          name: broker.broker_name,
          server: broker.broker_name,
          selectable: false,
          serverUrl: '',
          feedStatusUrl: '',
          logoUrl: '',
          region: '',
          protocol: '',
        };
      }
    } else {
      // Identity-only directory entries show the broker name with a lock icon until configured.
      row = {
        id: `srv-${entry.id || entry.brokerId}`,
        brokerId: entry.brokerId,
        name: entry.brokerName,
        server: entry.brokerName,
        selectable: false,
        serverUrl: '',
        feedStatusUrl: '',
        logoUrl: '',
        region: '',
        protocol: '',
      };
    }

    // Key selectable rows by composite (brokerId, serverUrl) so multi-server brokers
    // are preserved rather than silently collapsed, while still preferring validated
    // selectable servers over identity-only placeholders for the same broker ID.
    const brokerKey = row.brokerId.trim().toLowerCase();
    if (!brokerKey) continue;
    if (row.selectable) {
      const serverKey = row.serverUrl.trim().toLowerCase();
      const compositeKey = `${brokerKey}|${serverKey}`;
      rowsByBrokerId.delete(`${brokerKey}|`);
      selectableBrokerKeys.add(brokerKey);
      if (!rowsByBrokerId.has(compositeKey)) {
        rowsByBrokerId.set(compositeKey, row);
      }
    } else if (!selectableBrokerKeys.has(brokerKey)) {
      const identityKey = `${brokerKey}|`;
      if (!rowsByBrokerId.has(identityKey)) {
        rowsByBrokerId.set(identityKey, row);
      }
    }
  }

  // Keep `row.id` unchanged when unique (preserving `srv-${id}` expectations),
  // and disambiguate only on actual `id` collisions across merged directory sources.
  const seenIds = new Set<string>();
  return [...rowsByBrokerId.values()].map((row) => {
    if (!seenIds.has(row.id)) {
      seenIds.add(row.id);
      return row;
    }
    const brokerKey = row.brokerId.trim().toLowerCase();
    let candidateId = `${row.id}:${brokerKey}`;
    let suffix = 2;
    while (seenIds.has(candidateId)) {
      candidateId = `${row.id}:${brokerKey}:${suffix}`;
      suffix += 1;
    }
    seenIds.add(candidateId);
    return { ...row, id: candidateId };
  });
}

// Sorts broker rows alphabetically while keeping pinned brokers (e.g. MetaQuotes Ltd.) first.
export function sortBrokerDirectoryRows(
  rows: readonly BrokerDirectoryRow[],
): BrokerDirectoryRow[] {
  const pinnedSet = new Set(PINNED_BROKER_NAMES.map((name) => name.toLowerCase()));

  return [...rows].sort((a, b) => {
    const aPinned = pinnedSet.has(a.name.toLowerCase()) ? 0 : 1;
    const bPinned = pinnedSet.has(b.name.toLowerCase()) ? 0 : 1;
    if (aPinned !== bPinned) return aPinned - bPinned;

    return a.name.localeCompare(b.name);
  });
}
