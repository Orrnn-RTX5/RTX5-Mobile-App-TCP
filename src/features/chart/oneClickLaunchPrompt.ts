// =============================================================================
// FILE: src/features/chart/oneClickLaunchPrompt.ts
//
// Process-lifetime (resets cleanly on every cold app launch) One-Click prompt
// gate. Ensures the first tap to enable One-Click Trading after opening the app
// always surfaces the short confirmation popup once (as well as for fresh
// accounts that have not yet accepted the disclaimer), without nagging on
// subsequent toggles within the same app launch.
// =============================================================================

const oneClickLaunchPromptAcceptedKeys = new Set<string>();

function normalizeOneClickSessionKey(accountKey?: string | null): string {
  const cleaned = typeof accountKey === 'string' ? accountKey.trim().toLowerCase() : '';
  return cleaned || '__guest__';
}

export function shouldPromptOneClickOnEnableTap(params: Readonly<{
  oneClickDisclaimerAccepted: boolean;
  oneClickAccepted: boolean;
  accountKey?: string | null;
}>): boolean {
  // Always prompt if the account has never accepted the disclaimer.
  if (!params.oneClickDisclaimerAccepted) {
    return true;
  }
  // When turning One-Click ON (currently OFF) for the first time in this app launch,
  // show the short confirmation popup once.
  const key = normalizeOneClickSessionKey(params.accountKey);
  if (!params.oneClickAccepted && !oneClickLaunchPromptAcceptedKeys.has(key)) {
    return true;
  }
  return false;
}

export function markOneClickPromptAcceptedForLaunch(accountKey?: string | null): void {
  oneClickLaunchPromptAcceptedKeys.add(normalizeOneClickSessionKey(accountKey));
}

export function resetOneClickLaunchPromptStateForTests(): void {
  oneClickLaunchPromptAcceptedKeys.clear();
}
