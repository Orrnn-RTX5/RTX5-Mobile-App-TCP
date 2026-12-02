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
  value.replace(/\D+/g, '').slice(0, 8);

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
  const rawMessage =
    asString(record.message) ||
    asString(record.detail) ||
    asString(record.error) ||
    fallbackMessage;
  const error = new Error(redactSensitiveString(rawMessage));
  (error as Error & { status?: number }).status = status;
  return error;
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
  if (code.length < 6) {
    throw new Error('Enter the 6-digit verification code from your authenticator app.');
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
  const code = payload.code ? sanitizeTotpCode(payload.code) : undefined;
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
