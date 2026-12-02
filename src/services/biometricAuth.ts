// ============================================================================
// FILE: src/services/biometricAuth.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Defines the clean-room Biometric Lock adapter interface and safe runtime
//   fallback when `expo-local-authentication` is not installed in package.json.
//   A native build that includes `expo-local-authentication` (or a test double)
//   can register an adapter via `registerBiometricAuthAdapter`.
// ============================================================================

export type BiometricKind = 'fingerprint' | 'facial' | 'iris';

export interface BiometricAvailability {
  available: boolean;
  enrolled: boolean;
  supportedTypes: readonly BiometricKind[];
  reason?: 'unsupported' | 'not_enrolled' | 'expo_local_authentication_not_installed';
}

export interface BiometricAuthPromptOptions {
  promptMessage: string;
  cancelLabel?: string;
  fallbackLabel?: string;
  disableDeviceFallback?: boolean;
}

export type BiometricAuthResult =
  | { success: true }
  | {
      success: false;
      error:
        | 'not_available'
        | 'not_enrolled'
        | 'cancelled'
        | 'lockout'
        | 'failed';
      message?: string;
    };

export interface BiometricAuthAdapter {
  readonly id: string;
  getAvailability(): Promise<BiometricAvailability>;
  authenticate(options: BiometricAuthPromptOptions): Promise<BiometricAuthResult>;
}

const UNAVAILABLE_ADAPTER: BiometricAuthAdapter = Object.freeze({
  id: 'unavailable',
  async getAvailability(): Promise<BiometricAvailability> {
    return {
      available: false,
      enrolled: false,
      supportedTypes: [],
      reason: 'expo_local_authentication_not_installed',
    };
  },
  async authenticate(): Promise<BiometricAuthResult> {
    return {
      success: false,
      error: 'not_available',
      message: 'Biometric authentication module (expo-local-authentication) is not installed.',
    };
  },
});

let registeredAdapter: BiometricAuthAdapter = UNAVAILABLE_ADAPTER;

export function registerBiometricAuthAdapter(adapter: BiometricAuthAdapter | null): void {
  registeredAdapter = adapter ?? UNAVAILABLE_ADAPTER;
}

export function getBiometricAuthAdapter(): BiometricAuthAdapter {
  return registeredAdapter;
}

export async function checkBiometricAvailability(): Promise<BiometricAvailability> {
  return registeredAdapter.getAvailability();
}

export async function authenticateWithBiometrics(
  options: BiometricAuthPromptOptions,
): Promise<BiometricAuthResult> {
  const availability = await registeredAdapter.getAvailability();
  if (!availability.available) {
    return {
      success: false,
      error: availability.reason === 'not_enrolled' ? 'not_enrolled' : 'not_available',
      message: 'Biometric authentication is unavailable on this device.',
    };
  }
  if (!availability.enrolled) {
    return {
      success: false,
      error: 'not_enrolled',
      message: 'No biometrics are enrolled on this device.',
    };
  }
  return registeredAdapter.authenticate(options);
}
