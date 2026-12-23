// =============================================================================
// FILE: src/features/settings/SettingsScreen/settingsAccountLogo.ts
//
// Pure, zero-RN-dependency broker logo candidate resolver for SettingsScreen.
// Mirrors AccountsScreen & SidebarDrawer's Super Admin broker logo resolution
// so the active account card displays the real uploaded broker logo instead of
// falling back to a blank tile when `brokerConfig.logo_url` is a dead local
// bridge placeholder (`127.0.0.1:18404/brand/terminal-icon.png`), relative path,
// or missing from `brokerConfig`.
// =============================================================================

import {
  buildSuperAdminBrokerLogoUrl,
  isLocalBridgePlaceholderLogoUrl,
  normalizeSuperAdminLogoUrl,
} from '../../../api/superAdminBrokerLogos';
import { resolveSidebarBrokerLogoCandidates } from '../../../ui/components/sidebarBrokerLogo';

export type SettingsBrokerServerLike = Readonly<{
  broker_id?: string | null;
  broker_name?: string | null;
  server?: string | null;
  server_name?: string | null;
  server_domain?: string | null;
  services_domain?: string | null;
  domain_name?: string | null;
  logo_url?: string | null;
  enabled?: boolean;
}>;

export type SettingsAccountLogoInput = Readonly<{
  isLoggedIn: boolean;
  brokerId?: string | null;
  persistedLogoUrl?: string | null;
  brokerApiBase?: string | null;
  directoryApiBase?: string | null;
  brokerConfig?: Readonly<{
    broker_id?: string | null;
    broker_name?: string | null;
    server_name?: string | null;
    logo_url?: string | null;
  }> | null;
  brokerServers?: readonly (SettingsBrokerServerLike | null | undefined)[];
  accountServerName?: string | null;
  rewriteBridgeUrl?: ((value: string) => string) | null;
}>;

const normalizeLookupKey = (value?: string | null): string =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');

const normalizeBrokerSlug = (value?: string | null): string =>
  String(value ?? '').trim().toLowerCase();

function pushNormalizedCandidate(
  out: string[],
  seen: Set<string>,
  rawUrl: string | null | undefined,
  directoryApiBase: string,
  brokerApiBase: string,
  rewriteBridgeUrl?: ((value: string) => string) | null,
): void {
  const raw = String(rawUrl ?? '').trim();
  if (!raw || isLocalBridgePlaceholderLogoUrl(raw)) return;

  const baseForNormalize = directoryApiBase || brokerApiBase;
  const normalized =
    normalizeSuperAdminLogoUrl(raw, baseForNormalize) ||
    (brokerApiBase && brokerApiBase !== baseForNormalize
      ? normalizeSuperAdminLogoUrl(raw, brokerApiBase)
      : '') ||
    (/^https?:\/\//i.test(raw) || /^data:image\//i.test(raw) ? raw : '');

  if (!normalized || isLocalBridgePlaceholderLogoUrl(normalized)) return;

  const finalUri = typeof rewriteBridgeUrl === 'function' ? rewriteBridgeUrl(normalized) : normalized;
  if (!finalUri || isLocalBridgePlaceholderLogoUrl(finalUri) || seen.has(finalUri)) return;

  seen.add(finalUri);
  out.push(finalUri);
}

/**
 * Returns an ordered, deduplicated list of valid renderable broker logo URLs
 * for the active account on SettingsScreen:
 *   1. Live Super Admin broker directory matches by `brokerId` (fresh logo updates)
 *   2. Shared `resolveSidebarBrokerLogoCandidates` (persisted + config + directory)
 *   3. Directory server matches by `broker_name` / `server` / `accountServerName`
 *   4. Raw `brokerConfig.logo_url` and `persistedLogoUrl` normalized against Super Admin
 *   5. Canonical Super Admin endpoint `https://superadmin.orrnn.com/api/v1/brokers/<id>/logo`
 */
export function resolveSettingsAccountLogoCandidates(
  input: SettingsAccountLogoInput,
): readonly string[] {
  if (!input.isLoggedIn) return [];

  const directoryApiBase = String(input.directoryApiBase ?? '').trim();
  const brokerApiBase = String(input.brokerApiBase ?? '').trim();
  const activeBrokerId = normalizeBrokerSlug(input.brokerId);
  const out: string[] = [];
  const seen = new Set<string>();

  const servers = (input.brokerServers ?? []).filter(
    (row): row is SettingsBrokerServerLike => Boolean(row) && row?.enabled !== false,
  );

  // 1. Live directory match by brokerId first so Super Admin logo updates reflect immediately.
  if (activeBrokerId) {
    for (const row of servers) {
      if (normalizeBrokerSlug(row.broker_id) === activeBrokerId) {
        pushNormalizedCandidate(
          out,
          seen,
          row.logo_url,
          directoryApiBase,
          brokerApiBase,
          input.rewriteBridgeUrl,
        );
      }
    }
  }

  // 2. Shared SidebarDrawer candidate resolution (persisted -> verified brokerConfig -> directory).
  const sidebarCandidates = resolveSidebarBrokerLogoCandidates({
    isLoggedIn: input.isLoggedIn,
    brokerId: input.brokerId,
    persistedLogoUrl: input.persistedLogoUrl ?? undefined,
    brokerApiBase: brokerApiBase || undefined,
    directoryApiBase: directoryApiBase || undefined,
    brokerConfig: input.brokerConfig ?? undefined,
    brokerServers: servers,
  });
  for (const uri of sidebarCandidates) {
    pushNormalizedCandidate(
      out,
      seen,
      uri,
      directoryApiBase,
      brokerApiBase,
      input.rewriteBridgeUrl,
    );
  }

  // 3. Fallback directory lookup by broker/server display name when brokerId differs or is absent.
  const nameKeys = new Set(
    [
      input.brokerConfig?.broker_name,
      input.brokerConfig?.server_name,
      input.accountServerName,
      input.brokerId,
    ]
      .map(normalizeLookupKey)
      .filter(Boolean),
  );

  let matchedDirectoryBrokerId = '';
  if (nameKeys.size > 0) {
    for (const row of servers) {
      const rowKeys = [
        row.broker_id,
        row.broker_name,
        row.server,
        row.server_name,
        row.server_domain,
        row.services_domain,
        row.domain_name,
      ]
        .map(normalizeLookupKey)
        .filter(Boolean);

      if (rowKeys.some((key) => nameKeys.has(key))) {
        if (!matchedDirectoryBrokerId && row.broker_id) {
          matchedDirectoryBrokerId = normalizeBrokerSlug(row.broker_id);
        }
        pushNormalizedCandidate(
          out,
          seen,
          row.logo_url,
          directoryApiBase,
          brokerApiBase,
          input.rewriteBridgeUrl,
        );
      }
    }
  }

  // 4. Direct normalized fallback for persisted logo or brokerConfig logo (even if broker_id omitted).
  pushNormalizedCandidate(
    out,
    seen,
    input.persistedLogoUrl,
    directoryApiBase,
    brokerApiBase,
    input.rewriteBridgeUrl,
  );
  pushNormalizedCandidate(
    out,
    seen,
    input.brokerConfig?.logo_url,
    directoryApiBase,
    brokerApiBase,
    input.rewriteBridgeUrl,
  );

  // 5. Canonical Super Admin broker logo endpoint fallback (`.../api/v1/brokers/<id>/logo`).
  const canonicalBrokerId =
    activeBrokerId ||
    normalizeBrokerSlug(input.brokerConfig?.broker_id) ||
    matchedDirectoryBrokerId;
  if (canonicalBrokerId && directoryApiBase) {
    const canonicalUrl = buildSuperAdminBrokerLogoUrl(canonicalBrokerId, directoryApiBase);
    pushNormalizedCandidate(
      out,
      seen,
      canonicalUrl,
      directoryApiBase,
      brokerApiBase,
      input.rewriteBridgeUrl,
    );
  }

  return out;
}
