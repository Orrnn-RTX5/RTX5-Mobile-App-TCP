// =============================================================================
// FILE: src/services/brokerSessionRestorePlan.ts
//
// WHAT THIS FILE DOES:
//   Determines during cold startup session restore (`restoreBrokerSession`)
//   whether the stored auth credential bundle or routing manifest needs to be
//   rewritten to SecureStore. SecureStore writes are relatively slow on mobile
//   devices, so `resolveBrokerSessionRestoreWrites` skips writing whenever both
//   records are already in canonical format and match the directory-verified
//   `nextManifest`.
// =============================================================================

// Canonicality check and type for the persisted broker session routing manifest.
import { isCanonicalStoredBrokerSessionManifest, type ActiveBrokerSessionManifest } from '../state/activeBrokerSessionStorage';

// Canonicality check and type for the persisted auth credential bundle.
import { isCanonicalStoredAuthCredentialBundle, type SecureAuthCredentialBundle } from '../state/secureCredentialBundle';

/** Called only after directory revalidation and broker/account-bound secure reads. */
export function resolveBrokerSessionRestoreWrites(
  manifest: ActiveBrokerSessionManifest,
  credentials: SecureAuthCredentialBundle,
  nextManifest: ActiveBrokerSessionManifest,
) {
  return {
    // Rewrite credentials if the stored bundle was not in canonical format or if its `brokerId` casing changed.
    rewriteCredentials: !isCanonicalStoredAuthCredentialBundle(credentials) || credentials.brokerId !== nextManifest.brokerId,

    // Rewrite manifest if the stored manifest was not canonical, any field differs from `nextManifest`, or key counts differ.
    rewriteManifest: !isCanonicalStoredBrokerSessionManifest(manifest) ||
      Object.entries(nextManifest).some(([key, value]) => manifest[key as keyof ActiveBrokerSessionManifest] !== value) ||
      Object.keys(manifest).length !== Object.keys(nextManifest).length,
  };
}
