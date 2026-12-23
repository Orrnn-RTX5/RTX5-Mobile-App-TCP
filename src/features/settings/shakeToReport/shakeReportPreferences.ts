// =============================================================================
// FILE: src/features/settings/shakeToReport/shakeReportPreferences.ts
//
// WHAT THIS FILE DOES (in simple words):
// Stores the user's "Disable Shake-to-Report" choice and decides which routes
// must never be hijacked by a shake-triggered bug-report prompt. Kept tiny and
// self-contained (AsyncStorage only) so the host does not need the global
// user-preferences store for this one flag.
// =============================================================================

// AsyncStorage key for the persisted "shake-to-report disabled" choice.
export const SHAKE_TO_REPORT_DISABLED_KEY = 'rtx5.shakeToReportDisabled.v1';

// Minimal key/value storage surface so unit tests can inject a fake.
export type ShakeReportStorage = Readonly<{
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}>;

// Loads AsyncStorage lazily so plain-Node tests can import this module
// (with an injected fake storage) without a React Native runtime.
function defaultStorage(): ShakeReportStorage {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('@react-native-async-storage/async-storage') as {
    default?: ShakeReportStorage;
  } & ShakeReportStorage;
  return (mod.default ?? mod) as ShakeReportStorage;
}

// Routes where a shake must never interrupt the user: active order entry and
// position close/modify tickets, plus the bug-report contact screen itself.
const SHAKE_REPORT_EXCLUDED_ROUTE_PREFIXES = [
  '/trade/order-ticket',
  '/trade/close-position',
  '/trade/modify-position',
  '/settings/contact-developer',
] as const;

// True when shakes must not prompt for a bug report on this route.
export function isShakeReportExcludedRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return SHAKE_REPORT_EXCLUDED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// Reads the persisted choice; any storage failure means "not disabled".
export async function loadShakeReportDisabled(
  storage: ShakeReportStorage = defaultStorage(),
): Promise<boolean> {
  try {
    return (await storage.getItem(SHAKE_TO_REPORT_DISABLED_KEY)) === 'true';
  } catch {
    return false;
  }
}

// Persists the choice so the shake prompt stays off across app restarts.
export async function saveShakeReportDisabled(
  disabled: boolean,
  storage: ShakeReportStorage = defaultStorage(),
): Promise<void> {
  try {
    await storage.setItem(SHAKE_TO_REPORT_DISABLED_KEY, disabled ? 'true' : 'false');
  } catch {
    // Best-effort only: a failed write must never break the current flow.
  }
}
