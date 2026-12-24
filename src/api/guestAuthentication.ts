// ============================================================================
// FILE: src/api/guestAuthentication.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module handles unauthenticated guest login (`POST /auth/login`) and new
// demo account registration (`POST /auth/register`) against a selected public
// broker (`PublicBrokerContext`).
//
// Specifically, it:
//   1. Validates the demo registration form (`validateDemoForm`,
//      `demoRegistrationBody`) and serializes login credentials
//      (`loginRequestBody`), preserving arbitrary-precision integer logins via
//      `BigInt(value).toString()`.
//   2. Switches the local Binary TCP bridge (`switchTcpBroker`) to the target
//      broker before sending `/auth/login` or `/auth/register`.
//   3. Normalizes the returned session (`normalizeGuestSession`) while verifying
//      that `broker_id` matches the selected broker and redacting any sensitive
//      tokens/passwords from error messages (`authenticationError`).
//
// HOW THIS WORKS IN THE UI:
//   - Login Screen (`app/login.tsx`) & Demo Registration Screen (`app/register.tsx`):
//     Uses `validateDemoForm` for inline form validation, `isDemoRegistrationEnabled`
//     to toggle the demo signup button, and `authenticateGuest` to log the user
//     in or create a demo account, displaying `GuestAuthError` messages (including
//     rate-limit countdowns via `retryAt` and duplicate-account warnings when
//     `ambiguous === true`).
// ============================================================================

// Import helper to verify the user has not switched or dismissed the selected public broker
import { isPublicBrokerContextCurrent, type PublicBrokerContext } from '../state/publicBrokerContext';

// Import latency-instrumented fetch wrapper
import { timedFetch } from '../utils/apiLatency';

// Import redaction helper so backend error strings never leak passwords or tokens in UI alerts
import { redactSensitiveString } from '../utils/securityRedaction';

// Import helper to switch the local Binary TCP bridge (`127.0.0.1:18404`) before authenticating
import { switchTcpBroker } from './broker';

// Import phone format validator so demo registration enforces required phone numbers before submitting
import { isValidPhoneNumber } from '../utils/contactValidation';
import {
  readRawAccountGroup,
  resolveAccountEnvironment,
  type AccountEnvironment,
  type AccountEnvironmentSource,
} from '../domain/accountType';

// Normalized session credentials and metadata returned after guest login or demo registration
export type GuestSession = Readonly<{
  accessToken: string; refreshToken: string; expiresAt: string; accountLogin: string;
  brokerId: string; investor: boolean; metadata: Record<string, unknown>;
  accountType?: AccountEnvironment;
  accountEnvironmentSource?: AccountEnvironmentSource;
  rawGroup?: string;
}>;

// Structured error thrown when guest login or demo registration fails
export class GuestAuthError extends Error {
  constructor(message: string, public status = 0, public code = '', public retryAt = 0, public ambiguous = false) { super(message); }
}

// Validates and returns a positive integer account login string (supporting >53-bit integers via BigInt), or `''` if invalid
export const positiveAccountLogin = (value: unknown): string => {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) return '';
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  return /^\d+$/.test(text) && BigInt(text) > 0n ? text : '';
};

// Validates and normalizes a `/auth/login` or `/auth/register` response payload into a `GuestSession`
export function normalizeGuestSession(payload: any, brokerId: string, operation: 'login' | 'register', now = Date.now()): GuestSession {
  const accessToken = payload?.access_token ?? payload?.token;
  const accountLogin = positiveAccountLogin(payload?.account_login ?? payload?.accountLogin ?? (operation === 'register' ? payload?.login : undefined));
  if (typeof accessToken !== 'string' || !accessToken.trim() || !accountLogin || payload?.broker_id !== brokerId) {
    throw new GuestAuthError('The server returned an incomplete or mismatched trading session. Use login or account recovery.', 0, 'INVALID_SESSION', 0, operation === 'register');
  }

  let expires = NaN;
  const raw = payload.expires_at;
  if (typeof raw === 'number' || typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw)) {
    const value = Number(raw); expires = value > 1e12 ? value : value * 1000;
  } else if (typeof raw === 'string') expires = Date.parse(raw);

  if (!Number.isFinite(expires) && Number(payload.expires_in) > 0) expires = now + Number(payload.expires_in) * 1000;

  const metadata = Object.fromEntries(
    [
      'name',
      'broker_name',
      'group',
      'Group',
      'account_group',
      'accountGroup',
      'server',
      'leverage',
      'currency',
      'balance',
      'is_demo',
      'isDemo',
      'demo',
      'account_type',
      'accountType',
      'account_mode',
      'accountMode',
      'account_kind',
      'accountKind',
      'environment',
      'env',
      'type',
      'mode',
      'kind',
      'is_contest',
      'isContest',
      'contest',
    ]
      .filter((key) => payload[key] !== undefined)
      .map((key) => [key, payload[key]]),
  );
  const envEvidence = resolveAccountEnvironment(metadata, true);
  const rawGroup = readRawAccountGroup(metadata);

  return Object.freeze({ accessToken: accessToken.trim(), refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : '',
    expiresAt: Number.isFinite(expires) && expires > 0 ? new Date(expires).toISOString() : '',
    accountLogin, brokerId, investor: payload.login_type === 'investor' || payload.role === 'investor' || payload.investor === true,

    // API keys are deliberately excluded from the session and metadata, while
    // explicit backend environment/group fields are preserved for accurate Demo/Real badges.
    metadata,
    accountType: envEvidence.accountType,
    accountEnvironmentSource: envEvidence.source,
    ...(rawGroup ? { rawGroup } : {}),
  });
}

// Form fields entered by the user on the Demo Account Registration screen.
// Required by Manager `/api/v1/public/demo-account`: firstName, lastName, email, phone, password (+ confirmation).
// Optional: investorPassword (not required by Manager and ignored by Gateway `/auth/register`).
export type DemoForm = {
  name: string;
  firstName?: string;
  lastName?: string;
  email: string;
  phone: string;
  investorPassword?: string;
  password: string;
  confirmation: string;
};

// Returns true unless the broker config explicitly disables demo or general registration
export const isDemoRegistrationEnabled = (config: any): boolean => config?.demo_registration_enabled !== false && config?.registration_enabled !== false && config?.capabilities?.demo_registration_enabled !== false;

function resolveDemoNameParts(form: DemoForm): { firstName: string; lastName: string } {
  if (form.firstName !== undefined || form.lastName !== undefined) {
    return {
      firstName: (form.firstName ?? '').trim(),
      lastName: (form.lastName ?? '').trim(),
    };
  }

  const parts = form.name.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] ?? '',
    lastName: parts.slice(1).join(' '),
  };
}

// Validates the demo registration form and returns a user-facing error message or `null` when valid
export function validateDemoForm(form: DemoForm): string | null {
  const { firstName, lastName } = resolveDemoNameParts(form);
  if (!firstName) return 'Enter your first name.';
  if (!lastName) return 'Enter your last name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return 'Enter a valid email address.';
  const trimmedPhone = (form.phone ?? '').trim();
  if (!trimmedPhone) return 'Enter your phone number.';
  if (!isValidPhoneNumber(trimmedPhone)) return 'Enter a valid phone number (7–15 digits).';
  if (!form.password) return 'Enter a master password.';
  if (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/[0-9]/.test(form.password)) return 'Master password: use at least 8 characters, including a letter and a number.';
  if (!form.confirmation) return 'Confirm your master password.';
  if (form.password !== form.confirmation) return 'Master passwords must match exactly.';
  const investorPassword = form.investorPassword ?? '';
  if (investorPassword && (investorPassword.length < 8 || !/[A-Za-z]/.test(investorPassword) || !/[0-9]/.test(investorPassword))) {
    return 'Investor password: use at least 8 characters, including a letter and a number.';
  }

  return null;
}

// Builds the allowlisted request body for demo registration after validating `form`
export function demoRegistrationBody(form: DemoForm, brokerId: string) {
  const error = validateDemoForm(form); if (error) throw new GuestAuthError(error, 400, 'INVALID_INPUT');
  const { firstName, lastName } = resolveDemoNameParts(form);
  const fullName = `${firstName} ${lastName}`.trim();
  const phone = form.phone.trim().replace(/[\s\-().]/g, '');
  const investorPassword = form.investorPassword ?? '';
  return {
    name: fullName,
    first_name: firstName,
    last_name: lastName,
    email: form.email.trim(),
    username: form.email.trim(),
    phone,
    ...(investorPassword ? { investor_pass: investorPassword } : {}),
    password: form.password,
    broker_id: brokerId,
  };
}

// Serializes the request body for `POST /auth/login`, preserving exact integer precision for numeric logins
export function loginRequestBody(identity: string, password: string, brokerId: string, otpCode?: string): string {
  const value = identity.trim(); if (!value || !password) throw new GuestAuthError('Enter your login and password.');
  if (/^\d+$/.test(value) && !positiveAccountLogin(value)) throw new GuestAuthError('Enter a positive account login.');
  const trimmedOtp = typeof otpCode === 'string' ? otpCode.trim() : '';
  const extra = trimmedOtp ? { otp_code: trimmedOtp, totp_code: trimmedOtp, code: trimmedOtp } : {};
  const rest = JSON.stringify({ password, broker_id: brokerId, ...extra }).slice(1);

  // Keep arbitrary-size numeric account identities exact without converting to Number.
  return /^\d+$/.test(value) && positiveAccountLogin(value)
    ? `{"login":${BigInt(value).toString()},${rest}` : JSON.stringify({ username: value, password, broker_id: brokerId, ...extra });
}

// Maps an HTTP error status, response payload, and `Retry-After` header into a redacted `GuestAuthError`
export function authenticationError(status: number, payload: any, retryAfter: string | null, registering: boolean, now = Date.now()): GuestAuthError {
  const code = typeof payload?.code === 'string' ? payload.code : typeof payload?.error === 'string' ? payload.error : payload?.error?.code || (status === 0 ? 'NETWORK_ERROR' : '');
  const messages: Record<string, string> = {
    INVALID_INPUT: 'Check your name, email and password.', WEAK_PASSWORD: 'Choose a stronger password.',
    DEMO_REGISTRATION_DISABLED: 'Demo signup is disabled for this broker. You can still log in or browse as a guest.',
    CONFLICT: 'This identity already exists. Try logging in or recovering the account.',
    CALCULATION_POLICY_UNSUPPORTED: 'This broker’s calculation policy does not support demo signup.',
  };

  const ambiguous = registering && (status === 0 || status >= 500 && (status !== 503 || !['DEMO_REGISTRATION_UNAVAILABLE', 'DEMO_THROTTLE_UNAVAILABLE', 'DEMO_POLICY_UNAVAILABLE'].includes(code)));
  const backendMessage = typeof payload?.message === 'string' ? redactSensitiveString(payload.message.trim()) : '';
  const message = ambiguous ? 'The result could not be confirmed. An account may have been created. Try login or account recovery before submitting again.'
    : status === 0 ? 'Could not connect to the broker. Check your internet connection and try again.'
    : backendMessage || messages[code] || (status === 413 ? 'The submitted information is too large.' : status === 429 ? 'Too many requests. Wait before trying again.'
      : status === 503 ? registering ? 'Demo signup is unavailable because of broker configuration, policy or licensing. Try login or continue as a guest.' : 'The broker login service is unavailable. Try again later.'
      : status >= 500 ? 'The broker service is unavailable. Try again later.' : status === 401 ? 'The login or password was not accepted.' : 'Authentication was not accepted. Check your details.');

  const seconds = Number(retryAfter);
  const retryAt = retryAfter ? Number.isFinite(seconds) ? now + Math.max(0, seconds) * 1000 : Date.parse(retryAfter) || 0 : 0;

  return new GuestAuthError(message, status, code, retryAt, ambiguous);
}

// Multi-step guest demo registration + login timeout (30s) and demo-groups lookup timeout (12s)
// so slow 2G links do not create a server demo account and then abort before `/auth/login`.
const GUEST_AUTH_TIMEOUT_MS = 30_000;
const GUEST_DEMO_GROUPS_TIMEOUT_MS = 12_000;

// Per-broker cache for resolved Manager demo group metadata (`GET /api/v1/public/demo-groups`).
const cachedBrokerDemoGroups = new Map<string, { group: string; leverage?: number; currency?: string; expiresAt: number }>();

function pickPreferredDemoGroup(payload: any): { group: string; leverage?: number; currency?: string } {
  const rows: Array<{ name?: unknown; leverage?: unknown; currency?: unknown }> = Array.isArray(payload?.groups)
    ? payload.groups
    : Array.isArray(payload)
      ? payload
      : [];

  const validRows = rows.filter((row): row is { name: string; leverage?: unknown; currency?: unknown } =>
    typeof row?.name === 'string' && row.name.trim().length > 0,
  );

  const picked =
    validRows.find(row => /^demo[\\/].*std/i.test(row.name.trim())) ||
    validRows.find(row => /^demo[\\/]/i.test(row.name.trim())) ||
    validRows.find(row => /demo/i.test(row.name.trim())) ||
    validRows.find(row => row.name.trim().toLowerCase() !== 'live');

  const parsedLeverage = Number(picked?.leverage);
  const leverage = Number.isFinite(parsedLeverage) && parsedLeverage > 0 ? parsedLeverage : undefined;
  const currency = typeof picked?.currency === 'string' && picked.currency.trim() ? picked.currency.trim() : undefined;

  return {
    group: picked ? picked.name.trim() : 'demo/STD',
    ...(leverage !== undefined ? { leverage } : {}),
    ...(currency !== undefined ? { currency } : {}),
  };
}

async function fetchManagerDemoGroup(
  context: PublicBrokerContext,
  origin: string,
  signal: AbortSignal,
): Promise<{ group: string; leverage?: number; currency?: string }> {
  const cached = cachedBrokerDemoGroups.get(context.brokerId);
  if (cached && cached.expiresAt > Date.now()) {
    return { group: cached.group, leverage: cached.leverage, currency: cached.currency };
  }

  try {
    const response = await timedFetch(`${origin}/api/v1/public/demo-groups`, {
      method: 'GET',
      credentials: 'omit',
      signal,
      headers: { Accept: 'application/json', 'X-Broker-ID': context.brokerId },
    }, { label: 'auth.guest.demoGroups', method: 'GET', endpoint: '/api/v1/public/demo-groups', source: 'auth', timeoutMs: GUEST_DEMO_GROUPS_TIMEOUT_MS });

    if (response.ok) {
      const payload = await response.json().catch(() => ({}));
      const resolved = pickPreferredDemoGroup(payload);
      cachedBrokerDemoGroups.set(context.brokerId, { ...resolved, expiresAt: Date.now() + 60_000 });

      return resolved;
    }
  } catch {
    // Fall back to canonical demo/STD if the demo-groups lookup fails.
  }

  return { group: 'demo/STD' };
}

function parseAuthJsonText(text: string): { ok: boolean; payload: any } {
  try {
    const payload = JSON.parse(
      text.replace(/("(?:account_login|accountLogin|login|Login)"\s*:\s*)(\d{16,})(?=\s*[,}])/g, '$1"$2"'),
    );

    return { ok: true, payload };
  } catch {
    return { ok: false, payload: {} };
  }
}

async function requestManagerDemoAccountCreate(
  context: PublicBrokerContext,
  origin: string,
  group: string,
  fields: { email: string; password: string; investorPass: string; firstName: string; lastName: string; phone: string },
  signal: AbortSignal,
): Promise<{ response: Response; parsed: { ok: boolean; payload: any }; createdLogin: string }> {
  const response = await timedFetch(`${origin}/api/v1/public/demo-account`, {
    method: 'POST',
    credentials: 'omit',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Broker-ID': context.brokerId },
    body: JSON.stringify({
      group,
      email: fields.email,
      master_pass: fields.password,
      ...(fields.investorPass ? { investor_pass: fields.investorPass } : {}),
      first_name: fields.firstName,
      last_name: fields.lastName,
      phone: fields.phone,
    }),
  }, { label: 'auth.guest.register', method: 'POST', endpoint: '/api/v1/public/demo-account', source: 'auth', timeoutMs: GUEST_AUTH_TIMEOUT_MS });

  const parsed = parseAuthJsonText(await response.text());
  const createdLogin = positiveAccountLogin(
    parsed.payload?.login ?? parsed.payload?.Login ?? parsed.payload?.account_login ?? parsed.payload?.accountLogin,
  );

  return { response, parsed, createdLogin };
}

async function registerPublicDemoViaManager(
  context: PublicBrokerContext,
  record: Record<string, unknown>,
  signal: AbortSignal,
): Promise<GuestSession> {
  const email = String(record.email ?? record.username ?? '').trim();
  const password = String(record.password ?? record.master_pass ?? '');
  const investorPass = typeof record.investor_pass === 'string' ? record.investor_pass : '';
  const rawFirstName = typeof record.first_name === 'string' ? record.first_name.trim() : '';
  const rawLastName = typeof record.last_name === 'string' ? record.last_name.trim() : '';
  const rawName = typeof record.name === 'string' ? record.name.trim() : '';
  const nameParts = rawName.split(/\s+/).filter(Boolean);
  const firstName = rawFirstName || nameParts[0] || 'Trader';
  const lastName = rawLastName || nameParts.slice(1).join(' ') || 'Trader';
  const rawPhone = typeof record.phone === 'string' ? record.phone.trim() : '';
  const phone = rawPhone || '+12025550100';
  const origin = new URL(context.extendedApiBase).origin;
  const resolvedGroup = await fetchManagerDemoGroup(context, origin, signal);
  if (signal.aborted || !isPublicBrokerContextCurrent(context)) {
    throw new GuestAuthError('Authentication was cancelled.');
  }

  const group = resolvedGroup.group;
  const fields = { email, password, investorPass, firstName, lastName, phone };

  const { response: createResponse, parsed: createParsed, createdLogin } = await requestManagerDemoAccountCreate(
    context,
    origin,
    group,
    fields,
    signal,
  );

  if (!createParsed.ok && createResponse.ok) {
    throw new GuestAuthError('The broker returned an invalid authentication response. Try again later.', createResponse.status, 'INVALID_RESPONSE', 0, true);
  }

  const createPayload = createParsed.payload;
  if (!createResponse.ok || !createdLogin) {
    const errorStatus = !createResponse.ok ? createResponse.status : (createResponse.status === 201 ? 422 : 500);
    throw authenticationError(errorStatus, createPayload, createResponse.headers.get('Retry-After'), true);
  }

  if (signal.aborted || !isPublicBrokerContextCurrent(context)) {
    throw new GuestAuthError('Authentication was cancelled.');
  }

  const loginResponse = await timedFetch(`${context.extendedApiBase}/auth/login`, {
    method: 'POST',
    credentials: 'omit',
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Broker-ID': context.brokerId },
    body: loginRequestBody(createdLogin, password, context.brokerId),
  }, { label: 'auth.guest.login', method: 'POST', endpoint: '/auth/login', source: 'auth', timeoutMs: GUEST_AUTH_TIMEOUT_MS });

  const loginParsed = parseAuthJsonText(await loginResponse.text());
  if (!loginParsed.ok && loginResponse.ok) {
    throw new GuestAuthError('The broker returned an invalid authentication response. Try again later.', loginResponse.status, 'INVALID_RESPONSE', 0, true);
  }

  const loginPayload = loginParsed.payload;
  if (!loginResponse.ok) {
    throw authenticationError(loginResponse.status, loginPayload, loginResponse.headers.get('Retry-After'), true);
  }

  if (signal.aborted || !isPublicBrokerContextCurrent(context)) {
    throw new GuestAuthError('Authentication was cancelled.');
  }

  const resolvedBrokerId =
    typeof loginPayload?.broker_id === 'string' &&
    loginPayload.broker_id.trim().toLowerCase() === context.brokerId.trim().toLowerCase()
      ? context.brokerId
      : (loginPayload?.broker_id ?? context.brokerId);

  return normalizeGuestSession({
    ...loginPayload,
    login: loginPayload?.account_login ?? loginPayload?.login ?? createdLogin,
    account_login: loginPayload?.account_login ?? loginPayload?.login ?? createdLogin,
    broker_id: resolvedBrokerId,
    name: createPayload?.name ?? createPayload?.Name ?? (rawName || `${firstName} ${lastName}`.trim()),
    broker_name: createPayload?.broker_name ?? context.name,
    group: createPayload?.group ?? createPayload?.Group ?? group,
    server: createPayload?.server ?? createPayload?.Server ?? context.name,
    leverage: createPayload?.leverage ?? createPayload?.Leverage ?? resolvedGroup.leverage,
    currency: createPayload?.currency ?? createPayload?.Currency ?? resolvedGroup.currency,
    balance: createPayload?.balance ?? createPayload?.Balance,
  }, context.brokerId, 'register');
}

// Executes `/auth/login` or `/auth/register` against `context.extendedApiBase` with a 30-second timeout and broker-switch guard
export async function authenticateGuest(context: PublicBrokerContext, operation: 'login' | 'register', body: string | Record<string, unknown>, signal: AbortSignal): Promise<GuestSession> {
  if (!isPublicBrokerContextCurrent(context)) throw new GuestAuthError('Broker selection changed.');
  if (signal.aborted) throw new GuestAuthError('Authentication was cancelled.', 0, 'AUTH_CANCELLED');
  const controller = new AbortController(); const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; abort(); }, GUEST_AUTH_TIMEOUT_MS);
  try {
    const isLocalTcpBridge = Boolean(context.endpoints.tcpAddr) || context.extendedApiBase.includes('127.0.0.1:18404');
    if (isLocalTcpBridge) {
      await switchTcpBroker(
        { brokerId: context.brokerId, name: context.name, tcpAddr: context.endpoints.tcpAddr },
        controller.signal,
      );
    }

    // Cancelled or timed out while the bridge was prepared: never send the login.
    if (controller.signal.aborted) throw Object.assign(new Error('Authentication was aborted.'), { name: 'AbortError' });
    const parsedRecord: Record<string, unknown> | null =
      operation === 'register'
        ? (typeof body === 'string'
          ? (() => { try { return JSON.parse(body); } catch { return null; } })()
          : (body && typeof body === 'object' ? body : null))
        : null;

    const hasManagerDemoCredentials = Boolean(
      parsedRecord &&
      typeof parsedRecord.email === 'string' &&
      parsedRecord.email.trim() &&
      typeof parsedRecord.password === 'string' &&
      parsedRecord.password,
    );

    if (operation === 'register' && isLocalTcpBridge && hasManagerDemoCredentials && parsedRecord) {
      return await registerPublicDemoViaManager(context, parsedRecord, controller.signal);
    }

    const response = await timedFetch(`${context.extendedApiBase}/auth/${operation}`, {
      method: 'POST', credentials: 'omit', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Broker-ID': context.brokerId },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }, { label: `auth.guest.${operation}`, method: 'POST', endpoint: `/auth/${operation}`, source: 'auth', timeoutMs: GUEST_AUTH_TIMEOUT_MS });

    const text = await response.text();

    // Preserve account identity when a server returns an integer larger than JS precision.
    const parsed = parseAuthJsonText(text);
    if (!parsed.ok && response.ok) {
      throw new GuestAuthError('The broker returned an invalid authentication response. Try again later.', response.status, 'INVALID_RESPONSE', 0, operation === 'register');
    }

    const payload = parsed.payload;
    if (!response.ok) {
      if (
        operation === 'register' &&
        hasManagerDemoCredentials &&
        parsedRecord &&
        response.status === 500 &&
        String(payload?.message ?? '').toLowerCase().includes('failed to create trading account')
      ) {
        return await registerPublicDemoViaManager(context, parsedRecord, controller.signal);
      }

      throw authenticationError(response.status, payload, response.headers.get('Retry-After'), operation === 'register');
    }

    if (response.status !== (operation === 'register' ? 201 : 200)) throw new GuestAuthError('Unexpected authentication response. Use login or recovery.', response.status, 'INVALID_SESSION', 0, operation === 'register');
    if (signal.aborted || !isPublicBrokerContextCurrent(context)) throw new GuestAuthError('Authentication was cancelled.');

    return normalizeGuestSession(payload, context.brokerId, operation);
  } catch (error) {
    if (signal.aborted || !isPublicBrokerContextCurrent(context)) throw new GuestAuthError('Authentication was cancelled.', 0, 'AUTH_CANCELLED');
    if (error instanceof GuestAuthError) throw error;
    if (timedOut || error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      const ambiguous = operation === 'register';
      throw new GuestAuthError(ambiguous ? authenticationError(0, {}, null, true).message
        : 'Login request timed out. Check your connection and try again.', 0, 'AUTH_TIMEOUT', 0, ambiguous);
    }

    throw authenticationError(0, {}, null, operation === 'register');
  } finally { clearTimeout(timeout); signal.removeEventListener('abort', abort); }
}
