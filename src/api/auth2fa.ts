import { apiClient } from './apiClient';
import { redactSensitiveString } from '../utils/securityRedaction';

export type Auth2faRequester = (
  endpoint: string,
  options?: RequestInit,
) => Promise<Response>;

export interface TotpEnrollPayload {
  broker_id?: string;
  issuer?: string;
  account_name?: string;
}

export interface TotpEnrollResponse {
  enrolled: boolean;
  enabled: boolean;
  secret: string;
  otpauth_uri: string;
  recovery_codes: string[];
}

export interface TotpVerifyPayload {
  broker_id?: string;
  code: string;
}

export interface TotpVerifyResponse {
  verified: boolean;
  enabled: boolean;
}

export interface TotpDisablePayload {
  broker_id?: string;
  code?: string;
}

export interface TotpDisableResponse {
  disabled: boolean;
}

type JsonRecord = Record<string, unknown>;

const asRecord = (value: unknown): JsonRecord =>
  value && typeof value === 'object' ? (value as JsonRecord) : {};

const asString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const asBoolean = (value: unknown, fallback = false): boolean =>
  typeof value === 'boolean' ? value : fallback;

export const sanitizeTotpCode = (value: string): string =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 12);

export const TOTP_OR_RECOVERY_CODE_PATTERN = /^(?:\d{6,8}|[A-Z0-9]{12})$/;

export const isValidTotpOrRecoveryCode = (value: string): boolean =>
  TOTP_OR_RECOVERY_CODE_PATTERN.test(sanitizeTotpCode(value));

export interface TotpStatusStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
}

export interface TotpAccountScope {
  brokerId?: string | null;
  accountLogin?: string | null;
}

const TOTP_ENABLED_STORAGE_PREFIX = 'rtx5:auth:2fa:enabled:v1';

const resolveDefaultTotpStatusStorage = (): TotpStatusStorage | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as {
      default?: TotpStatusStorage;
    };
    return mod?.default ?? null;
  } catch {
    return null;
  }
};

export const buildTotpEnabledStorageKey = (scope: TotpAccountScope): string | null => {
  const login = typeof scope.accountLogin === 'string' ? scope.accountLogin.trim() : '';
  if (!login) return null;
  const broker = typeof scope.brokerId === 'string' && scope.brokerId.trim()
    ? scope.brokerId.trim()
    : 'default';
  return `${TOTP_ENABLED_STORAGE_PREFIX}:${encodeURIComponent(broker)}:${encodeURIComponent(login)}`;
};

export async function getPersistedTotpEnabled(
  scope: TotpAccountScope,
  storage: TotpStatusStorage | null = resolveDefaultTotpStatusStorage(),
): Promise<boolean> {
  const key = buildTotpEnabledStorageKey(scope);
  if (!key || !storage) return false;
  try {
    const raw = await storage.getItem(key);
    return raw === '1' || raw === 'true';
  } catch {
    return false;
  }
}

export async function setPersistedTotpEnabled(
  scope: TotpAccountScope,
  enabled: boolean,
  storage: TotpStatusStorage | null = resolveDefaultTotpStatusStorage(),
): Promise<void> {
  const key = buildTotpEnabledStorageKey(scope);
  if (!key || !storage) return;
  try {
    if (enabled) {
      await storage.setItem(key, '1');
    } else if (typeof storage.removeItem === 'function') {
      await storage.removeItem(key);
    } else {
      await storage.setItem(key, '0');
    }
  } catch {
    // Ignore storage write failures so 2FA UI remains responsive.
  }
}

export const redactTotpEnrollSecrets = (): null => null;

export const normalizeTotpEnrollResponse = (raw: unknown): TotpEnrollResponse => {
  const record = asRecord(raw);
  const recoveryCodes = Array.isArray(record.recovery_codes)
    ? record.recovery_codes
        .map((code) => (typeof code === 'string' ? code.trim() : ''))
        .filter((code) => code.length > 0)
    : [];

  return {
    enrolled: asBoolean(record.enrolled, true),
    enabled: asBoolean(record.enabled, false),
    secret: asString(record.secret),
    otpauth_uri: asString(record.otpauth_uri),
    recovery_codes: recoveryCodes,
  };
};

export const normalizeTotpVerifyResponse = (raw: unknown): TotpVerifyResponse => {
  const record = asRecord(raw);
  return {
    verified: asBoolean(record.verified, false),
    enabled: asBoolean(record.enabled, false),
  };
};

export const normalizeTotpDisableResponse = (raw: unknown): TotpDisableResponse => {
  const record = asRecord(raw);
  return {
    disabled: asBoolean(record.disabled, false),
  };
};

const parseAuth2faJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const buildAuth2faError = (status: number, data: unknown, fallbackMessage: string): Error => {
  const record = asRecord(data);
  const code = asString(record.error) || asString(record.code) || undefined;
  const rawMessage =
    asString(record.message) ||
    asString(record.detail) ||
    asString(record.error) ||
    fallbackMessage;
  const error = new Error(redactSensitiveString(rawMessage));
  (error as Error & { status?: number; code?: string }).status = status;
  if (code) {
    (error as Error & { status?: number; code?: string }).code = code;
  }
  return error;
};

export const isTotpNotEnrolledError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const record = error as { status?: unknown; code?: unknown; message?: unknown };
  if (record.status !== 404) return false;
  const code = typeof record.code === 'string' ? record.code.trim().toLowerCase() : '';
  const message = typeof record.message === 'string' ? record.message : '';
  return code === 'not_found' || /2fa not enrolled/i.test(message);
};

export async function enrollTraderTotp(
  payload: TotpEnrollPayload = {},
  options: { requestFn?: Auth2faRequester; signal?: AbortSignal } = {},
): Promise<TotpEnrollResponse> {
  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn('/auth/2fa/enroll', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  const data = await parseAuth2faJson(response);
  if (!response.ok) {
    throw buildAuth2faError(
      response.status,
      data,
      'Unable to start two-factor authenticator setup right now.',
    );
  }
  return normalizeTotpEnrollResponse(data);
}

export async function verifyTraderTotp(
  payload: TotpVerifyPayload,
  options: { requestFn?: Auth2faRequester; signal?: AbortSignal } = {},
): Promise<TotpVerifyResponse> {
  const code = sanitizeTotpCode(payload.code);
  if (!isValidTotpOrRecoveryCode(code)) {
    throw new Error('Enter the 6-digit verification code from your authenticator app or a 12-character recovery code.');
  }

  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn('/auth/2fa/verify', {
    method: 'POST',
    body: JSON.stringify({
      ...(payload.broker_id ? { broker_id: payload.broker_id } : {}),
      code,
    }),
    signal: options.signal,
  });
  const data = await parseAuth2faJson(response);
  if (!response.ok) {
    throw buildAuth2faError(
      response.status,
      data,
      'Verification code was rejected. Check your authenticator clock and try again.',
    );
  }
  return normalizeTotpVerifyResponse(data);
}

export async function disableTraderTotp(
  payload: TotpDisablePayload = {},
  options: { requestFn?: Auth2faRequester; signal?: AbortSignal } = {},
): Promise<TotpDisableResponse> {
  const code = payload.code !== undefined ? sanitizeTotpCode(payload.code) : undefined;
  if (code && !isValidTotpOrRecoveryCode(code)) {
    throw new Error('Enter a 6-digit verification code or a 12-character recovery code.');
  }
  const requestFn = options.requestFn ?? apiClient;
  const response = await requestFn('/auth/2fa/disable', {
    method: 'POST',
    body: JSON.stringify({
      ...(payload.broker_id ? { broker_id: payload.broker_id } : {}),
      ...(code ? { code } : {}),
    }),
    signal: options.signal,
  });
  const data = await parseAuth2faJson(response);
  if (!response.ok) {
    throw buildAuth2faError(
      response.status,
      data,
      'Unable to disable two-factor authentication.',
    );
  }
  return normalizeTotpDisableResponse(data);
}
