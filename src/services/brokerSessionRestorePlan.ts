// =============================================================================
// FILE: brokerSessionRestorePlan.ts
//
// WHAT IT DOES
// At app start (restore), decides whether the saved login data must be
// WRITTEN AGAIN. Writing to secure storage is slow, so it is done only when
// needed: when the saved data is in an old format, or when something changed
// (for example the exact spelling of the broker id, or the setup version).
// =============================================================================

// Check: "is the saved manifest in today's exact format?"
import { isCanonicalStoredBrokerSessionManifest, type ActiveBrokerSessionManifest } from '../state/activeBrokerSessionStorage';
// Check: "are the saved tokens in today's exact format?"
import { isCanonicalStoredAuthCredentialBundle, type SecureAuthCredentialBundle } from '../state/secureCredentialBundle';

// Gives back two yes / no answers: rewriteCredentials and rewriteManifest.
/** Called only after directory revalidation and broker/account-bound secure reads. */
export function resolveBrokerSessionRestoreWrites(
  manifest: ActiveBrokerSessionManifest,
  credentials: SecureAuthCredentialBundle,
  nextManifest: ActiveBrokerSessionManifest,
) {
  return {
    // Save the tokens again if they are in an old format, or if they are saved
    // under a different spelling of the broker id.
    rewriteCredentials: !isCanonicalStoredAuthCredentialBundle(credentials) || credentials.brokerId !== nextManifest.brokerId,
    // Save the manifest again if it is in an old format, if any value differs
    // from the new manifest, or if it has a different number of fields.
    rewriteManifest: !isCanonicalStoredBrokerSessionManifest(manifest) ||
      Object.entries(nextManifest).some(([key, value]) => manifest[key as keyof ActiveBrokerSessionManifest] !== value) ||
      Object.keys(manifest).length !== Object.keys(nextManifest).length,
  };
}
