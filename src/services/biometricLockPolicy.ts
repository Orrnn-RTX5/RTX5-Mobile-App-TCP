// ============================================================================
// FILE: src/services/biometricLockPolicy.ts
// ============================================================================
// Pure state-transition helpers governing when BiometricLockGate locks or stays
// unlocked across cold launch and OS AppState background/foreground transitions.
// ============================================================================

export interface BiometricLockTransitionInput {
  biometricLockEnabled: boolean;
  isLoggedIn: boolean;
  prevAppState: string;
  nextAppState: string;
  unlockInProgress: boolean;
  backgroundedAtMs: number | null;
  nowMs: number;
  relockGraceMs?: number;
}

export const BIOMETRIC_RELOCK_GRACE_MS = 2_500;

export function shouldInitialLockOnLaunch(
  biometricLockEnabled: boolean,
  isLoggedIn: boolean,
): boolean {
  return Boolean(biometricLockEnabled && isLoggedIn);
}

/**
 * Determines whether returning to `active` should re-engage the biometric gate.
 * - Never triggers on iOS `inactive -> active` transitions (which occur when
 *   Face ID, OS alerts, or Control Center appear transiently).
 * - Never triggers if a biometric unlock prompt is currently in progress.
 * - Requires genuine `background -> active` after exceeding `relockGraceMs`.
 */
export function shouldRelockOnAppStateReturn(input: BiometricLockTransitionInput): boolean {
  if (!input.biometricLockEnabled || !input.isLoggedIn) {
    return false;
  }
  if (input.unlockInProgress) {
    return false;
  }
  if (input.nextAppState !== 'active') {
    return false;
  }
  if (input.prevAppState === 'inactive') {
    return false;
  }
  if (input.backgroundedAtMs === null) {
    return false;
  }
  const graceMs = input.relockGraceMs ?? BIOMETRIC_RELOCK_GRACE_MS;
  return input.nowMs - input.backgroundedAtMs >= graceMs;
}
