// ============================================================================
// FILE: src/api/publicDemo.ts
// PURPOSE: Client module for the unauthenticated Public Demo Account Service
//          (`GET /public/demo-status`, `GET /public/demo-groups`, and
//          `POST /public/demo-account`) and demo broker directory route
//          resolution (`resolveOrrnnDemoBrokerAuthRoute`).
//
// WHAT IT DOES IN THE UI:
//   - Powers the "Open Demo Account" / Registration Screen (`app/register.tsx`).
//   - Checks whether the Orrnn demo provisioning service is healthy
//     (`getOrrnnDemoStatus`, `isOrrnnDemoHealthy`) and loads available demo
//     account groups (`getOrrnnDemoGroups`) to populate the registration form.
//   - Submits the user's registration form (`createOrrnnDemoAccount`) to
//     provision a new demo login, validates the returned login/broker/group
//     identity, and resolves the broker directory auth route so the app can
//     immediately sign the user into their new demo account.
//   - Translates 5xx/network gateway errors into clean, user-friendly alerts on
//     the registration screen (`OrrnnDemoApiError`).
// ============================================================================

// Import latency-instrumented fetch wrapper for telemetry tracking on demo provisioning calls.
import { timedFetch } from '../utils/apiLatency';

// Import broker endpoint discovery and validation helpers used to preflight post-registration login routing.
import {
  type BrokerServiceDiscovery,
  resolveBrokerEndpointSet,
  type ValidatedBrokerEndpointSet,
} from './brokerRouting';

// User-facing error message shown on the Registration Screen when the demo service is unreachable or returns 5xx.
const DEMO_SETUP_TEMPORARILY_UNAVAILABLE_MESSAGE =
  'Demo account service is temporarily unavailable. Please try again in a moment.';

// Parse a string environment variable into a positive finite number, or return 0 if invalid/missing.
function configuredPositiveNumber(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

// Canonical broker_id for the Orrnn public demo broker from build-time Expo environment variables.
export const ORRNN_DEMO_BROKER_ID = process.env.EXPO_PUBLIC_ORRNN_DEMO_BROKER_ID || '';

// Default initial virtual deposit balance for newly created demo accounts (e.g., 10000).
export const ORRNN_DEMO_INITIAL_BALANCE = configuredPositiveNumber(
  process.env.EXPO_PUBLIC_ORRNN_DEMO_INITIAL_BALANCE,
);

// Origin broker identifier sent in the demo account creation payload (e.g., 'orrnn-demo-mobile').
export const ORRNN_DEMO_ORIGIN_BROKER =
  process.env.EXPO_PUBLIC_ORRNN_DEMO_ORIGIN_BROKER || '';

// Human-readable display name for the demo account source shown on the Registration Screen.
export const ORRNN_DEMO_ORIGIN_BROKER_DISPLAY_NAME =
  process.env.EXPO_PUBLIC_ORRNN_DEMO_ORIGIN_BROKER_DISPLAY_NAME ||
  'Orrnn demo mobile';

// Field label for the demo account origin broker on the Registration Screen.
export const ORRNN_DEMO_ORIGIN_BROKER_LABEL =
  process.env.EXPO_PUBLIC_ORRNN_DEMO_ORIGIN_BROKER_LABEL ||
  'Demo account source';

// Expected canonical group returned by the server when an Orrnn demo account is created.
export const ORRNN_DEMO_CANONICAL_GROUP = 'orrnn-demo/demo-std';

// Public API v1 base URL from environment configuration.
export const PUBLIC_API_V1_BASE_URL =
  process.env.EXPO_PUBLIC_API_V1_BASE_URL || '';

// Dedicated Public Demo Manager API base URL (`https://demomanager.orrnn.com/api/v1`).
export const PUBLIC_DEMO_API_BASE_URL =
  process.env.EXPO_PUBLIC_DEMO_API_BASE_URL || '';

/**
 * Response payload from `GET /public/demo-status`.
 */
export interface OrrnnDemoStatusResponse {
  // Service identifier (must be `'orrnn-demo'`).
  service: string;

  // Health status string (must be `'ok'`).
  status: string;

  // Broker availability state (must be `'active'`).
  broker: string;

  // Canonical broker identifier (must match `ORRNN_DEMO_BROKER_ID`).
  broker_id: string;

  // Number of demo account groups available for signup.
  demo_groups_available: number;

  // Total number of demo accounts provisioned by the service.
  total_demo_accounts: number;

  // Database connectivity state (must be `'connected'`).
  database: string;
}

/**
 * Typed error thrown by public demo API calls, carrying the HTTP status code
 * (or `0` for network/configuration failures) and a user-safe message for the Registration UI.
 */
export class OrrnnDemoApiError extends Error {
  // HTTP status code (e.g., 409, 502) or 0 when the network request could not be completed.
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'OrrnnDemoApiError';
    this.statusCode = statusCode;
  }
}

// Map HTTP status codes from demo setup endpoints into user-friendly error copy.
function getDemoSetupUnavailableMessage(statusCode: number): string {
  // Use the standard temporary unavailable banner for 5xx gateway/server errors or missing config (0).
  if (statusCode >= 500 || statusCode === 0) {
    return DEMO_SETUP_TEMPORARILY_UNAVAILABLE_MESSAGE;
  }

  // Fallback message for non-5xx setup errors.
  return 'Demo account setup is temporarily unavailable. Please try again.';
}

/**
 * Evaluates whether the `GET /public/demo-status` response indicates a healthy,
 * ready-to-provision Orrnn demo service matching the configured `ORRNN_DEMO_BROKER_ID`.
 */
export function isOrrnnDemoHealthy(status: OrrnnDemoStatusResponse | null | undefined): boolean {
  return (
    Boolean(ORRNN_DEMO_BROKER_ID) &&
    (status?.service === 'orrnn-demo' || status?.service === 'rtx5-demo') &&
    status.broker_id === ORRNN_DEMO_BROKER_ID &&
    status.status === 'ok' &&
    status.broker === 'active' &&
    status.database === 'connected' &&
    status.demo_groups_available > 0
  );
}

/**
 * Fetches `GET /public/demo-status` to check if demo account registration is available in the UI.
 */
export async function getOrrnnDemoStatus(): Promise<OrrnnDemoStatusResponse> {
  // Fail fast with a user-safe message if the demo API base URL is not configured.
  if (!PUBLIC_DEMO_API_BASE_URL) {
    throw new OrrnnDemoApiError(0, DEMO_SETUP_TEMPORARILY_UNAVAILABLE_MESSAGE);
  }

  let response: Response;

  try {
    // Issue a timed GET request to `/public/demo-status`.
    response = await timedFetch(`${PUBLIC_DEMO_API_BASE_URL}/public/demo-status`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
      },
    }, {
      label: 'publicDemo.status',
      method: 'GET',
      endpoint: '/public/demo-status',
      source: 'publicDemo',
    });
  } catch (_error) {
    // Surface a clean network error message if fetch rejects.
    throw new OrrnnDemoApiError(
      0,
      'Network error - unable to reach the demo account service.',
    );
  }

  // Convert non-2xx HTTP responses into a friendly OrrnnDemoApiError.
  if (!response.ok) {
    throw new OrrnnDemoApiError(
      response.status,
      getDemoSetupUnavailableMessage(response.status),
    );
  }

  return response.json();
}

/**
 * Metadata for a single selectable demo group returned by `GET /public/demo-groups`.
 */
export interface OrrnnDemoGroup {
  // Group identifier passed as `group` when creating a demo account (e.g., `"demo\\RTX5-Demo"`).
  name: string;

  // Human-readable group description shown in the Registration UI.
  description: string;

  // Account deposit currency code (e.g., `"USD"`).
  currency: string;

  // Default account leverage ratio (e.g., `100` for 1:100).
  leverage: number;
}

/**
 * Response envelope from `GET /public/demo-groups`.
 */
export interface OrrnnDemoGroupsResponse {
  // List of available demo groups.
  groups: OrrnnDemoGroup[];

  // Total number of groups returned.
  count: number;
}

/**
 * Request DTO for `POST /public/demo-account` submitted by the Registration Screen.
 */
export interface CreateOrrnnDemoAccountRequest {
  // Selected demo group name from `getOrrnnDemoGroups()`.
  group: string;

  // User's email address.
  email: string;

  // Master trading password chosen by the user.
  master_pass: string;

  // User's first name.
  first_name: string;

  // Optional user last name (omitted from wire body if blank).
  last_name?: string;

  // Optional user phone number (omitted from wire body if blank).
  phone?: string;

  // Initial virtual deposit balance.
  initial_balance: number;

  // Origin broker identifier (`ORRNN_DEMO_ORIGIN_BROKER`).
  origin_broker: string;
}

/**
 * Validated response returned by `POST /public/demo-account` upon successful demo account creation.
 */
export interface OrrnnDemoAccountResponse {
  // Newly allocated numeric MT5/RTX5 account login number.
  login: number;

  // Canonical broker ID (`orrnn-demo`).
  broker_id: string;

  // Canonical demo group assigned by the server (`orrnn-demo/demo-std`).
  group: string;
}

// Broker directory row shape accepted when resolving the demo broker's authentication route.
type OrrnnDemoBrokerDiscovery = BrokerServiceDiscovery & {
  broker_id?: string | null;
  broker_name?: string | null;
  logo_url?: string | null;
};

/**
 * Resolved authentication and WebSocket endpoint route for signing into a newly created demo account.
 */
export type OrrnnDemoBrokerAuthRoute = {
  // Trimmed target broker ID.
  brokerId: string;

  // Validated v2 API base URL used for post-registration `loginAPI`, or `''` if missing.
  serverUrl: string;

  // Trimmed broker logo URL if present in the directory row.
  logoUrl: string;

  // Full validated endpoint set (`apiBase`, `feedWsBase`, `tradeWsBase`, etc.), or `null` if invalid/missing.
  endpoints: ValidatedBrokerEndpointSet | null;

  // Indicates whether a valid route was resolved from the broker directory or is missing.
  source: 'broker-directory' | 'missing';
};

/**
 * Locates `brokerId` in the broker directory and validates its service endpoints via `resolveBrokerEndpointSet`.
 * Used by `app/register.tsx` before and after demo account creation so the app can immediately sign in.
 */
export function resolveOrrnnDemoBrokerAuthRoute(
  brokerId: string,
  brokers: readonly OrrnnDemoBrokerDiscovery[],
): OrrnnDemoBrokerAuthRoute {
  const routeBrokerId = brokerId.trim();

  // Require an exact case-sensitive match on `broker_id`.
  const broker = brokers.find(
    (candidate) => candidate.broker_id?.trim() === routeBrokerId,
  );

  // Return `source: 'missing'` if the broker is not present in the directory list.
  if (!broker) {
    return {
      brokerId: routeBrokerId,
      serverUrl: '',
      logoUrl: '',
      endpoints: null,
      source: 'missing',
    };
  }

  // Validate the broker's HTTPS and WebSocket endpoints.
  const resolution = resolveBrokerEndpointSet(broker);
  const endpoints = resolution.ok ? resolution.endpoints : null;

  return {
    brokerId: routeBrokerId,
    serverUrl: endpoints?.apiBase ?? '',
    logoUrl: broker.logo_url?.trim() ?? '',
    endpoints,
    source: endpoints
      ? 'broker-directory'
      : 'missing',
  };
}

/**
 * Retrieves the list of available demo groups for the orrnn broker.
 * The `name` field from the response items should be used as the `group`
 * parameter when creating a new demo account via POST /api/v1/public/demo-account.
 */
export async function getOrrnnDemoGroups(): Promise<OrrnnDemoGroupsResponse> {
  if (!PUBLIC_DEMO_API_BASE_URL) {
    throw new OrrnnDemoApiError(0, DEMO_SETUP_TEMPORARILY_UNAVAILABLE_MESSAGE);
  }

  let response: Response;

  try {
    // Issue a timed GET request to `/public/demo-groups`.
    response = await timedFetch(`${PUBLIC_DEMO_API_BASE_URL}/public/demo-groups`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
      },
    }, {
      label: 'publicDemo.groups',
      method: 'GET',
      endpoint: '/public/demo-groups',
      source: 'publicDemo',
    });
  } catch (_error) {
    throw new OrrnnDemoApiError(
      0,
      'Network error - unable to fetch demo groups.',
    );
  }

  if (!response.ok) {
    throw new OrrnnDemoApiError(
      response.status,
      getDemoSetupUnavailableMessage(response.status),
    );
  }

  return response.json();
}

// Allowlist and trim fields on `CreateOrrnnDemoAccountRequest`, omitting blank optional strings (`last_name`, `phone`).
function compactDemoAccountRequest(
  data: CreateOrrnnDemoAccountRequest,
): CreateOrrnnDemoAccountRequest {
  const lastName = data.last_name?.trim();
  const phone = data.phone?.trim();

  return {
    group: data.group,
    email: data.email.trim(),
    master_pass: data.master_pass,
    first_name: data.first_name.trim(),
    ...(lastName ? { last_name: lastName } : {}),
    ...(phone ? { phone } : {}),
    initial_balance: data.initial_balance,
    origin_broker: data.origin_broker.trim(),
  };
}

// Extract a descriptive error code and message from a failed demo-account creation response.
async function getDemoAccountErrorMessage(response: Response): Promise<string> {
  const errorData = await response.json().catch(() => ({}));
  const code =
    errorData.code ||
    errorData.retcode ||
    errorData.error?.code ||
    errorData.detail?.code ||
    '';

  const message =
    errorData.message ||
    errorData.detail?.message ||
    errorData.detail ||
    errorData.error?.message ||
    errorData.error ||
    '';

  if (code && message) return `${code}: ${message}`;
  if (message) return String(message);
  if (code) return String(code);

  return `HTTP ${response.status}`;
}

/**
 * INTEGRATED: POST /api/v1/public/demo-account.
 *
 * Creates an unauthenticated Orrnn demo trading account for white-label
 * frontends. The server owns the orrnn-demo identity and live-group rejection;
 * the client sends only the exact public creation DTO.
 */
export async function createOrrnnDemoAccount(
  data: CreateOrrnnDemoAccountRequest,
): Promise<OrrnnDemoAccountResponse> {
  // Require both the demo API base URL and demo broker ID to be configured.
  if (!PUBLIC_DEMO_API_BASE_URL || !ORRNN_DEMO_BROKER_ID) {
    throw new OrrnnDemoApiError(0, DEMO_SETUP_TEMPORARILY_UNAVAILABLE_MESSAGE);
  }

  let response: Response;

  try {
    // POST the compacted, allowlisted registration body to `/public/demo-account`.
    response = await timedFetch(`${PUBLIC_DEMO_API_BASE_URL}/public/demo-account`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(compactDemoAccountRequest(data)),
    }, {
      label: 'publicDemo.createAccount',
      method: 'POST',
      endpoint: '/public/demo-account',
      source: 'register',
    });
  } catch (_error) {
    throw new OrrnnDemoApiError(
      0,
      'Network error - unable to create the demo account.',
    );
  }

  // The public demo-account contract returns 200 for success. Some server
  // errors are documented as 201 with an MT5-compatible ExceptionResult body,
  // so do not use response.ok here.
  if (response.status !== 200) {
    const serverMessage = await getDemoAccountErrorMessage(response);
    throw new OrrnnDemoApiError(
      response.status,
      `Demo account creation failed: ${serverMessage}`,
    );
  }

  // Parse the 200 OK JSON body and verify the returned account identity fields.
  const account = await response.json();

  // Require a positive integer login number.
  if (
    typeof account?.login !== 'number' ||
    !Number.isInteger(account.login) ||
    account.login <= 0
  ) {
    throw new OrrnnDemoApiError(
      response.status,
      'Demo account creation failed: response did not include a login number.',
    );
  }

  // Require `broker_id` to match `ORRNN_DEMO_BROKER_ID`.
  if (account.broker_id !== ORRNN_DEMO_BROKER_ID) {
    throw new OrrnnDemoApiError(
      response.status,
      'Demo account creation failed: response broker did not match the configured demo broker.',
    );
  }

  // Require `group` to match `ORRNN_DEMO_CANONICAL_GROUP` ('orrnn-demo/demo-std').
  if (account.group !== ORRNN_DEMO_CANONICAL_GROUP) {
    throw new OrrnnDemoApiError(
      response.status,
      'Demo account creation failed: response group did not match the canonical demo group.',
    );
  }

  return account as OrrnnDemoAccountResponse;
}
