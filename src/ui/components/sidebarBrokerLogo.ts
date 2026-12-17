// =============================================================================
// FILE: src/ui/components/sidebarBrokerLogo.ts
// PURPOSE: Pure URL normalizer and candidate resolver for the active broker's
//   avatar logo displayed in the `SidebarDrawer` profile header.
// UI ROLE:
//   - Ensures `SidebarDrawer` only replaces the default RTX5 `AppLogo` when the
//     user is logged in and has a valid, sanitized `https://` (or local loopback
//     `http://` / `data:image/*`) logo URL belonging to the currently active
//     `brokerId`.
//   - Returns an ordered, deduplicated list of candidate URLs (persisted logo ->
//     broker config logo -> broker directory server logos) so `SidebarDrawer`
//     can automatically fall back to the next URL if an image fails to load.
// =============================================================================

import { isLocalBridgePlaceholderLogoUrl } from '../../api/superAdminBrokerLogos';

// Minimal broker branding record. Both fields may be missing at runtime
// (a platform-default config can omit `broker_id`), so reads must stay safe.
type BrokerBranding = Readonly<{ broker_id?: string | null; logo_url?: string | null }>;

// Input parameters required to resolve prioritized broker logo URLs for the sidebar header.
type SidebarBrokerLogoInput = Readonly<{
  // Whether an authenticated trading session is currently active (guests always see the default RTX5 logo).
  isLoggedIn: boolean;

  // Identifier of the currently active broker (e.g., `'rtx5-demo'`); may be missing before login settles.
  brokerId?: string | null;

  // Optional logo URL persisted in the session/account store from login.
  persistedLogoUrl?: string;

  // Optional base URL of the active broker API server (used to resolve relative logo paths).
  brokerApiBase?: string;

  // Optional base URL of the global broker directory API (used to resolve relative directory logo paths).
  directoryApiBase?: string;

  // Optional runtime broker configuration object fetched from the active broker server.
  brokerConfig?: BrokerBranding | null;

  // Optional list of discovered broker servers from the directory service; entries may be partial.
  brokerServers?: readonly (BrokerBranding | null | undefined)[];
}>;

// Normalize a broker ID for case-insensitive comparison. Any non-string value
// (missing, null, number, object) becomes empty text, so a config without a
// usable `broker_id` can never crash with "Cannot read property 'trim'".
const normalizeBrokerId = (value: unknown): string => (typeof value === 'string' ? value.trim().toLowerCase() : '');

/** Native image sources need an absolute URL. Branding never receives auth headers. */
const normalizeLogoUri = (value: unknown, base?: string): string => {
  // Trim surrounding whitespace from the raw logo URL candidate; non-strings become empty.
  const raw = typeof value === 'string' ? value.trim() : '';

  // Return empty string if the input is null, undefined, or blank.
  if (!raw) return '';

  // Allow inline base64/data image URIs (`data:image/png;base64,...`) directly.
  if (/^data:image\//i.test(raw)) return raw;
  try {
    // Parse protocol-relative URLs (`//cdn...`) as `https:`, or resolve relative paths against `base` (with a guaranteed trailing slash).
    const url = raw.startsWith('//')
      ? new URL(`https:${raw}`)
      : new URL(raw, base ? `${base.replace(/\/+$/, '')}/` : undefined);

    // Permit plain `http:` only for local development loopback addresses (`127.0.0.1`, `localhost`, Android emulator `10.0.2.2`).
    const isLoopback =
      url.hostname === '127.0.0.1' ||
      url.hostname === 'localhost' ||
      url.hostname === '10.0.2.2';

    // Automatically upgrade non-loopback `http:` URLs to `https:` so iOS App Transport Security / Android cleartext rules don't reject the image.
    if (url.protocol === 'http:' && !isLoopback) url.protocol = 'https:';

    // Reject non-HTTP(S) schemes, missing hostnames, or URLs embedding credentials (`username`/`password`).
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) || !url.hostname || url.username || url.password) return '';

    // Return the canonicalized absolute URL string.
    return url.toString();
  } catch {
    // Return empty string if `new URL(...)` throws on malformed input.
    return '';
  }
};

/** Only the active broker's branding may replace the drawer's default avatar. */
export function resolveSidebarBrokerLogoCandidates(input: SidebarBrokerLogoInput): readonly string[] {
  // Normalize the active broker ID for matching.
  const brokerId = normalizeBrokerId(input.brokerId);

  // Logged-out/guest sessions or sessions without a broker ID never show a custom broker logo.
  if (!input.isLoggedIn || !brokerId) return [];

  // Priority 1: persisted logo URL saved with the active session, resolved against the directory or broker API base.
  const candidates = [normalizeLogoUri(input.persistedLogoUrl, input.directoryApiBase || input.brokerApiBase)];

  // Priority 2: live `brokerConfig.logo_url` only when the config verifiably belongs to the
  // active `brokerId`. A platform-default fallback (no usable `broker_id`) is skipped, so its
  // logo can never overwrite this broker's real logo.
  if (input.brokerConfig && brokerId.length > 0 && normalizeBrokerId(input.brokerConfig.broker_id) === brokerId) {
    candidates.push(normalizeLogoUri(input.brokerConfig.logo_url, input.brokerApiBase));
  }

  // Priority 3: any matching broker entry in the directory server list (`brokerServers`).
  for (const broker of input.brokerServers ?? []) {
    if (!broker) continue;
    if (brokerId.length > 0 && normalizeBrokerId(broker.broker_id) === brokerId) {
      candidates.push(normalizeLogoUri(broker.logo_url, input.directoryApiBase || input.brokerApiBase));
    }
  }

  // Filter out empty strings and dead local TCP bridge placeholder paths, then deduplicate while preserving priority order.
  return [...new Set(candidates.filter((uri) => Boolean(uri) && !isLocalBridgePlaceholderLogoUrl(uri)))];
}
