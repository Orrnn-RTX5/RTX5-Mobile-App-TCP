// ============================================================================
// FILE: src/services/biometricNativeAdapter.ts
// ============================================================================
// Bridges `biometricAuth.ts` to `expo-local-authentication` at app runtime
// while keeping the default `UNAVAILABLE_ADAPTER` intact in unit tests.
// ============================================================================

import {
  registerBiometricAuthAdapter,
  type BiometricAuthAdapter,
  type BiometricAuthResult,
  type BiometricAvailability,
  type BiometricKind,
} from './biometricAuth';

type BiometricAuthenticateOptions = Parameters<BiometricAuthAdapter['authenticate']>[0];

export interface ExpoLocalAuthenticationModule {
  AuthenticationType?: {
    FINGERPRINT?: number;
    FACIAL_RECOGNITION?: number;
    IRIS?: number;
  };
  hasHardwareAsync(): Promise<boolean>;
  isEnrolledAsync(): Promise<boolean>;
  supportedAuthenticationTypesAsync(): Promise<number[]>;
  authenticateAsync(options?: {
    promptMessage?: string;
    cancelLabel?: string;
    fallbackLabel?: string;
    disableDeviceFallback?: boolean;
  }): Promise<{
    success: boolean;
    error?: string;
    warning?: string;
  }>;
}

export type ExpoLocalAuthLoader = () => ExpoLocalAuthenticationModule | null;

const defaultLoadExpoLocalAuth: ExpoLocalAuthLoader = () => {
  try {
    // OTA safety for shipped binaries (Play Store #102 / App Store #43) that do not
    // statically link ExpoLocalAuthentication: probe optionally before requiring the JS package.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoCore = require('expo-modules-core') as { requireOptionalNativeModule?: (name: string) => unknown } | undefined;
    if (typeof expoCore?.requireOptionalNativeModule === 'function' && !expoCore.requireOptionalNativeModule('ExpoLocalAuthentication')) {
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-local-authentication') as ExpoLocalAuthenticationModule | undefined;
    if (
      mod &&
      typeof mod.hasHardwareAsync === 'function' &&
      typeof mod.isEnrolledAsync === 'function' &&
      typeof mod.authenticateAsync === 'function'
    ) {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
};

function mapAuthenticationTypes(
  rawTypes: number[],
  authEnum?: ExpoLocalAuthenticationModule['AuthenticationType'],
): BiometricKind[] {
  const fingerprintCode = authEnum?.FINGERPRINT ?? 1;
  const facialCode = authEnum?.FACIAL_RECOGNITION ?? 2;
  const irisCode = authEnum?.IRIS ?? 3;

  const mapped: BiometricKind[] = [];
  for (const code of rawTypes) {
    if (code === facialCode && !mapped.includes('facial')) {
      mapped.push('facial');
    } else if (code === fingerprintCode && !mapped.includes('fingerprint')) {
      mapped.push('fingerprint');
    } else if (code === irisCode && !mapped.includes('iris')) {
      mapped.push('iris');
    }
  }
  return mapped;
}

function mapAuthenticateError(
  errorCode: string | undefined,
  warning?: string,
): Extract<BiometricAuthResult, { success: false }> {
  const normalized = (errorCode ?? '').toLowerCase();
  if (
    normalized === 'user_cancel' ||
    normalized === 'system_cancel' ||
    normalized === 'app_cancel' ||
    normalized === 'user_fallback'
  ) {
    return {
      success: false,
      error: 'cancelled',
      message: warning || 'Authentication cancelled.',
    };
  }
  if (normalized === 'lockout' || normalized === 'lockout_permanent') {
    return {
      success: false,
      error: 'lockout',
      message: warning || 'Biometric authentication is locked. Try again later.',
    };
  }
  if (normalized === 'not_enrolled') {
    return {
      success: false,
      error: 'not_enrolled',
      message: warning || 'No biometrics enrolled on this device.',
    };
  }
  if (normalized === 'passcode_not_set' || normalized === 'not_available') {
    return {
      success: false,
      error: 'not_available',
      message: warning || 'Biometric authentication is not available on this device.',
    };
  }
  return {
    success: false,
    error: 'failed',
    message: warning || (errorCode ? `Biometric authentication failed (${errorCode}).` : 'Biometric authentication failed.'),
  };
}

export function createExpoBiometricAdapter(
  loadModule: ExpoLocalAuthLoader = defaultLoadExpoLocalAuth,
): BiometricAuthAdapter | null {
  const mod = loadModule();
  if (!mod) {
    return null;
  }

  return {
    id: 'expo-local-authentication',

    async getAvailability(): Promise<BiometricAvailability> {
      try {
        const hasHardware = await mod.hasHardwareAsync();
        if (!hasHardware) {
          return {
            available: false,
            enrolled: false,
            supportedTypes: [],
            reason: 'unsupported',
          };
        }

        const [enrolled, rawTypes] = await Promise.all([
          mod.isEnrolledAsync(),
          typeof mod.supportedAuthenticationTypesAsync === 'function'
            ? mod.supportedAuthenticationTypesAsync()
            : Promise.resolve<number[]>([]),
        ]);

        const supportedTypes = mapAuthenticationTypes(rawTypes, mod.AuthenticationType);
        return {
          available: enrolled,
          enrolled,
          supportedTypes,
          ...(enrolled ? {} : { reason: 'not_enrolled' as const }),
        };
      } catch {
        return {
          available: false,
          enrolled: false,
          supportedTypes: [],
          reason: 'unsupported',
        };
      }
    },

    async authenticate(options: BiometricAuthenticateOptions): Promise<BiometricAuthResult> {
      try {
        const result = await mod.authenticateAsync({
          promptMessage: options.promptMessage,
          cancelLabel: options.cancelLabel ?? 'Cancel',
          fallbackLabel: options.fallbackLabel ?? 'Use Passcode',
          disableDeviceFallback: options.disableDeviceFallback ?? false,
        });

        if (result.success) {
          return { success: true };
        }
        return mapAuthenticateError(result.error, result.warning);
      } catch (error) {
        return {
          success: false,
          error: 'failed',
          message: error instanceof Error && error.message ? error.message : 'Biometric authentication failed.',
        };
      }
    },
  };
}

let nativeBiometricInstalled = false;

export function installExpoBiometricAdapter(
  loadModule: ExpoLocalAuthLoader = defaultLoadExpoLocalAuth,
): boolean {
  if (nativeBiometricInstalled) {
    return true;
  }
  const adapter = createExpoBiometricAdapter(loadModule);
  if (!adapter) {
    return false;
  }
  registerBiometricAuthAdapter(adapter);
  nativeBiometricInstalled = true;
  return true;
}

export function resetNativeBiometricInstallerForTests(): void {
  nativeBiometricInstalled = false;
  registerBiometricAuthAdapter(null);
}
