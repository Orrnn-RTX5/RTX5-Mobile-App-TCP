// =============================================================================
// FILE: app/login.tsx
//
// What this file does (in simple words):
// This file implements the "/login" route and the AccountLoginScreen form where
// traders sign into an existing trading account by choosing their Broker Server
// and entering their Login ID and Password.
//
// Key features built into this file:
// 1. Broker Directory & Pre-Warming: Loads the verified list of brokers, lets
//    the user pick or type a Broker ID, checks that broker's "/health" endpoint
//    ahead of time (warming up DNS/TCP/TLS so tapping LOGIN is fast), and
//    automatically retries health checks with backoff if the network hiccups.
// 2. Saved Credentials & Dev Prefill: Securely loads remembered credentials
//    when "Remember me" was enabled, and optionally prefills test credentials
//    in local development builds.
// 3. Keyboard-Aware Form Scrolling: Automatically measures the focused input
//    box and scrolls it comfortably above the on-screen keyboard.
// 4. Atomic Session Commit & Fast Handoff: Sends the login request immediately
//    on touch-down, supports both V2 and legacy token shapes, detects read-only
//    investor logins, commits the encrypted session atomically before routing,
//    resumes any pending trade ticket intent, and defers non-urgent profile
//    enrichment and saved-account writes until after navigation starts.
// =============================================================================

// Import the unified AuthEntryScreen used by the default "/login" route export at the bottom of this file.
import { AuthEntryScreen } from '../src/features/auth/AuthEntryScreen';
import { useAutofillHighlightReset } from '../src/features/auth/autofillHighlightReset';

// Import FastPressable (aliased as Pressable) so buttons react on the very first touch frame without delay.
import { FastPressable as Pressable } from '../src/ui/components/FastPressable';

// Import Stack (to hide Expo Router's default header) and router (to navigate after login or on Back).
import { Stack, router } from 'expo-router';

// Import React and core hooks for form state, side effects, memoized values, mutable refs, and stable callbacks.
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';

// Import encrypted storage helpers to read, save, or clear remembered login credentials on the device.
import { getSecureItemAsync, setSecureItemAsync } from '../src/utils/secureStorage';

// Import core React Native UI building blocks, keyboard APIs, screen-dimension hook, and input event types.
import {
  ActivityIndicator, AppState, Image, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type NativeSyntheticEvent,
  type TextInputEndEditingEventData,
} from 'react-native';

// Import Ionicons vector icons for back arrows, user/lock icons, eye toggle, checkboxes, and status badges.
import Ionicons from '@expo/vector-icons/Ionicons';

// Import safe-area inset hook and type so content stays clear of notches, status bars, and home indicators.
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';

// Import hook returning the active theme mode ('dark' or 'light').
import { useThemeMode } from '../src/state/themeMode';

// Import saved-accounts store hook and secure password helpers so signed-in accounts appear in the Accounts switcher and autofill reliably.
import {
  useSavedAccounts,
  setSavedAccountPassword,
  getSavedAccountPassword,
  removeSavedAccountPassword,
  resolveSavedCredentialsForBroker,
} from '../src/state/savedAccounts';
import {
  clearSavedLoginPassword,
  saveSavedLoginCredentials,
} from '../src/state/savedLoginCredentials';
import { registerPendingPostAuthCredentialWork } from '../src/state/postAuthCredentialFlush';

// Import login HTTP API caller and helpers for abort/2FA challenge detection.
import {
  isLoginOtpChallengeError,
  isLoginOtpRequiredResponse,
  isLoginRequestAbortedError,
  loginAPI,
} from '../src/api/auth';

// Import security redaction helpers so passwords or tokens are never printed in logs or error alerts.
import { redactAuthPayload, redactSensitiveString } from '../src/api/authRedaction';

// Broker config API — validates broker_id before login and provides server_name
import { checkBrokerServerHealth, switchTcpBroker, type BrokerServer } from '../src/api/broker';
import { clearLegacyAuthSessionCredentials } from '../src/state/brokerSessionStorage';

// Import broker URL validation and endpoint resolution helpers so login only talks to verified broker servers.
import {
  // Builds a user-friendly error message when a broker's backend server URL is missing or unavailable.
  getBrokerBackendDomainUnavailableMessage,

  // Verifies that a candidate server_url matches the validated REST apiBase for that broker.
  isBrokerServerUrlForApiBase,

  // Trims and normalizes a broker server URL (removing trailing slashes, validating scheme/host).
  normalizeBrokerServerUrl,

  // Validates a raw broker directory row and extracts its complete REST + WebSocket endpoint set.
  resolveBrokerEndpointSet,

  // TypeScript type describing a fully validated set of broker REST and WebSocket URLs.
  type ValidatedBrokerEndpointSet,
} from '../src/api/brokerRouting';

// Import active theme color palette hook and its TypeScript color token type.
import { useTheme, type ThemeColors } from '../src/ui/theme/useTheme';

// Import React Query client hook so we can invalidate stale cached account queries after signing in.
import { useQueryClient } from '@tanstack/react-query';

// Import React Query hook that fetches and caches the directory of available broker servers.
import { useBrokerServers } from '../src/query/broker';

// Import helper that invalidates session-scoped React Query caches for a specific account namespace.
import {
  invalidateSessionQueryRoots,
} from '../src/query/authenticatedQueryScope';

// Import `useTranslation` hook (`t`) so all labels, hints, and error messages appear in the user's language.
import { useTranslation } from '../src/i18n/useTranslation';

// Import persistent user preferences hook (used here to inspect the active guest/logged-out broker ID).
import { useUserPreferences } from '../src/state/userPreferences';

// Import public demo broker constants so logged-out demo quotes map cleanly to the V2 demo login broker.
import {
  ORRNN_DEMO_PUBLIC_BROKER_ID,
  ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL,
  ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID,
} from '../src/api/orrnnDemoPublicMarket';

// Import helper that retrieves and clears any trade action the user tried to start right before being asked to log in.
import { consumePendingTradeAuthIntent } from '../src/features/trade/tradeAuthGate';

// Import account-environment helpers that determine whether an account is 'demo' or 'real' (live).
import {
  // Builds a canonical lookup key combining brokerId and accountLogin.
  buildAccountEnvironmentKey,

  // Safely merges new demo/real account evidence with any previously saved classification.
  mergeAccountEnvironment,

  // Extracts the raw MT5 group string (if present) from a login response payload.
  readRawAccountGroup,

  // Inspects login response fields to classify the account as demo, real, or unknown.
  resolveAccountEnvironment,

  // TypeScript type representing the resolved demo/real environment state for an account.
  type AccountEnvironmentState,
} from '../src/domain/accountType';

// Import safe back-navigation helper that pops history if available or falls back to "/" safely.
import { safeRouterBack } from '../src/utils/navigation';

// Import action-latency helper that measures touch-to-action responsiveness and runs immediate UI work.
import { runImmediateAction } from '../src/utils/actionLatency';

// Import external store and sheet components for the Broker Server dropdown picker.
import {
  // Creates an isolated tiny store for picker open/closed state so opening the picker doesn't re-render the whole form.
  createLoginBrokerPickerStore,

  // Render-prop wrapper that subscribes only the chevron button's accessibility expanded state to the picker store.
  LoginBrokerPickerExpandedState,

  // Searchable bottom-sheet modal displaying the list of available brokers.
  LoginBrokerPickerSheet,
} from '../src/features/settings/loginBrokerPicker';

// Import post-login bootstrap routine that fetches account summary, open positions, and pending orders.
import { bootstrapApp } from '../src/services/bootstrapApp';

// Import helper that writes audit entries (login requested, succeeded, blocked, failed) to the Terminal Journal.
import { recordAccountJournalEvent } from '../src/state/terminalJournalState';

// Import helper that preloads the Demo Account registration screen code before navigating to it.
import { preloadRegisterScreen } from '../src/features/settings/registerScreenPreload';

// Import atomic session coordinator functions that prevent race conditions if two logins/switches overlap.
import {
  // Reserves a new session-commit ticket so older in-flight login attempts cannot overwrite newer ones.
  authorizeBrokerSessionCommit,

  // Releases a session-commit ticket if the login fails, is cancelled, or finishes.
  cancelBrokerSessionCommitAuthorization,

  // Atomically saves credentials to SecureStore and updates runtime active-session + userPreferences state.
  commitBrokerSession,

  // Checks whether an error happened simply because a newer session superseded this login attempt.
  isStaleBrokerSessionCommitError,

  // TypeScript type for the commit authorization ticket.
  type BrokerSessionCommitAuthorization,
} from '../src/services/brokerSessionCoordinator';

// Import authentication response parsing helpers for broker ID matching, login number extraction, and token expiry.
import {
  // Case-insensitively compares two broker IDs after trimming whitespace.
  isSameBrokerId,

  // Reads and validates the trading account login ID from a login API response.
  readLoginAccountLogin,

  // Computes an ISO-8601 expiration timestamp from `expires_at` or `expires_in` in the login response.
  resolveLoginExpiresAtIso,

  // Chooses the best display server name from broker config, directory name, or broker ID fallback.
  resolveLoginServerName,
} from '../src/api/authSession';

// Import background profile enrichment helper that fills in real trader name and server name after login commits.
import { enrichSignedInAccountProfile } from '../src/api/authSessionProfile';

// Import helper that detects whether the login response represents a read-only "investor" password session.
import { isInvestorReadOnlySession } from '../src/api/investorSession';
import { InvestorReadOnlyLoginModal, useInvestorReadOnlyLoginConfirm } from '../src/features/auth/InvestorReadOnlyLoginModal';

// Import hook that checks the selected broker's config to see if "Register an account" should be shown or hidden.
import { useBrokerSignUpGate } from '../src/features/settings/BrokerDetailScreenRegistrationGate';

// Import helper that extracts session provenance metadata to guard post-login background fetches against stale writes.
import { getActiveBrokerSessionProvenance } from '../src/state/activeBrokerSession';

// Import layout math helper that calculates how far the ScrollView should scroll so the focused input stays above the keyboard.
import { resolveLoginFieldScrollOffset } from '../src/features/settings/loginKeyboardLayout';
import { FONT_SIZE, FONT_WEIGHT } from '../src/ui/theme/typography';

// Static copy strings and SecureStore key used by the AccountLoginScreen.
const LOGIN_SCREEN_COPY = {
  // Text shown in the top navigation bar.
  headerTitle: 'Login Account',

  // Main heading shown above the login inputs.
  sectionTitle: 'Sign in to your trading account',

  // Encrypted SecureStore key where remembered Broker ID + Login ID + Password are saved.
  savedLoginKey: 'rtx5_saved_login',
};

// Extra invisible touch padding (8px on every side) for smaller controls like checkboxes and picker buttons.
const LOGIN_TOUCH_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 } as const;

// Extra invisible touch padding (12px on every side) for primary action buttons like LOGIN and Register.
const LOGIN_BUTTON_HIT_SLOP = { top: 12, bottom: 12, left: 12, right: 12 } as const;

// Distance (24px) a finger can drift outside a pressed button before the press is cancelled.
const LOGIN_BUTTON_PRESS_RETENTION_OFFSET = { top: 24, bottom: 24, left: 24, right: 24 } as const;

// Short cooldown window (120 ms) blocking accidental double-taps on the LOGIN button within the same gesture.
const LOGIN_SUBMIT_PRESS_GUARD_MS = 120;

// Broker names pinned to the very top of the Broker Server dropdown list before alphabetical sorting.
const PINNED_LOGIN_BROKER_NAMES = ['MetaQuotes Ltd.'];

// Optional test-account credentials read from EXPO_PUBLIC_TEST_* environment variables during development.
const DEV_DEFAULT_LOGIN = {
  // Test broker identifier from env (or empty string if unset).
  brokerId: process.env.EXPO_PUBLIC_TEST_BROKER_ID || '',

  // Test broker display name from env (or empty string if unset).
  brokerName: process.env.EXPO_PUBLIC_TEST_BROKER_NAME || '',

  // Normalized test broker server URL from env.
  serverUrl: normalizeBrokerServerUrl(process.env.EXPO_PUBLIC_TEST_BROKER_SERVER_URL || ''),

  // Test trading account login ID from env.
  username: process.env.EXPO_PUBLIC_TEST_USERNAME || '',

  // Test trading account password from env.
  password: process.env.EXPO_PUBLIC_TEST_PASSWORD || '',
};

// True only in __DEV__ mode when prefill isn't disabled and all four test login env vars are provided.
const DEV_LOGIN_PREFILL_ENABLED =
  typeof __DEV__ !== 'undefined' &&
  __DEV__ &&
  process.env.EXPO_PUBLIC_PREFILL_TEST_LOGIN !== 'false' &&
  Boolean(
    DEV_DEFAULT_LOGIN.brokerId &&
    DEV_DEFAULT_LOGIN.serverUrl &&
    DEV_DEFAULT_LOGIN.username &&
    DEV_DEFAULT_LOGIN.password,
  );

// Shape of each validated, selectable broker entry shown in the Broker Server picker.
type LoginBrokerOption = {
  // Lowercased, trimmed brokerId used for fast case-insensitive lookup and deduplication.
  key: string;

  // Exact case-sensitive broker_id string from the server directory (sent to POST /auth/login).
  brokerId: string;

  // Human-friendly broker company/server name shown in the UI.
  brokerName: string;

  // Normalized HTTPS/HTTP base URL for this broker's gateway server.
  serverUrl: string;

  // Direct logo image URL from the broker directory (empty string if none).
  logoUrl: string;

  // Geographic server region label (for example, "EU", "US", "Asia").
  region: string;

  // Backend protocol label (for example, "MT5" or "TCP").
  protocol: string;

  // Validated REST and WebSocket endpoint URLs belonging to this broker.
  endpoints: ValidatedBrokerEndpointSet;

  // Optional verified domain used as a Clearbit logo fallback when logoUrl is empty.
  domain?: string;
};

// Helper that trims spaces and lowercases a broker ID so user typing matches directory rows case-insensitively.
const normalizeBrokerKey = (brokerId: string) => brokerId.trim().toLowerCase();

// A failed /health probe is retried while the same broker stays selected, so a
// transient cold-network failure clears itself instead of pinning "Selected
// broker is unavailable" (and a disabled LOGIN) on a healthy broker.
const BROKER_HEALTH_REPROBE_DELAYS_MS = [2000, 4000, 8000, 15000] as const;

// Builds a 1- or 2-letter uppercase avatar badge (like "MQ" or "BR") when a broker has no logo image.
const formatLoginBrokerInitials = (name: string) => {
  // Strip parenthesized notes, trim outer spaces, and split the broker name into non-empty words.
  const words = name
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  // Take the first letter of the first two words and convert them to uppercase.
  const initials = words.slice(0, 2).map((word) => word.charAt(0)).join('').toUpperCase();

  // Return the computed initials, or fall back to "BR" ("Broker") if the string had no letters.
  return initials || 'BR';
};

// Formats the secondary subtitle line inside the Broker Picker sheet (e.g. "orrnn-v2 / IN / MT5").
const formatBrokerOptionSubtitle = (option: LoginBrokerOption) => (
  [option.brokerId, option.region, option.protocol.toUpperCase()].filter(Boolean).join(' / ')
);

// Formats the compact hint shown right below the Broker Server input when a valid broker is selected.
const formatSelectedBrokerHint = (option: LoginBrokerOption) => (
  [option.brokerName, option.region].filter(Boolean).join(' / ')
);

// Schedules non-urgent post-login tasks (saving account, profile fetch, SecureStore write) after navigation paints.
const schedulePostLoginWork = (task: () => void) => {
  // Inner helper that queues the task on the next macrotask tick after the animation frame completes.
  const runAfterFrame = () => {
    setTimeout(task, 0);
  };

  // Wait one animation frame first when requestAnimationFrame exists so route navigation paints smoothly.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(runAfterFrame);
    return;
  }

  // Fallback for test/non-browser environments without requestAnimationFrame.
  setTimeout(task, 0);
};

// Dismisses the software keyboard on the next animation frame so keyboard teardown doesn't delay the LOGIN request.
const scheduleLoginKeyboardDismiss = () => {
  // Helper calling React Native's Keyboard.dismiss().
  const dismissKeyboard = () => Keyboard.dismiss();

  // Defer dismissal to the next animation frame when available.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(dismissKeyboard);
    return;
  }

  // Fallback to a 0ms timer if requestAnimationFrame is unavailable.
  setTimeout(dismissKeyboard, 0);
};

// Immutable snapshot of all form values captured synchronously at the exact moment the user taps LOGIN.
type LoginCredentialsSnapshot = {
  // Trimmed broker identifier entered or selected by the user.
  brokerId: string;

  // Validated server URL matching the selected broker's API base (or empty string if invalid).
  serverUrl: string;

  // Logo URL associated with the selected broker.
  logoUrl: string;

  // Trimmed trading account login ID.
  accountId: string;

  // Raw password string (not trimmed, because passwords can intentionally contain edge spaces).
  password: string;

  // Trimmed 2FA/TOTP or recovery code when entered or requested by challenge.
  otpCode: string;

  // Validated REST/WS endpoint set for the matched broker, or null if no directory broker matched.
  endpoints: ValidatedBrokerEndpointSet | null;
};

/**
 * Form screen for entering server credentials (login, password, server selection) to authenticate an account.
 */
// Exported login form screen component used directly or via LegacyLoginScreen.
export function AccountLoginScreen() {
  // Store action that inserts or updates an account row in the saved-accounts list.
  const upsertSavedAccount = useSavedAccounts((s) => s.upsertAccount);
  const savedAccountsHydrated = useSavedAccounts((s) => s.hasHydrated);

  // React Query client instance used to refresh session-scoped queries after login succeeds.
  const queryClient = useQueryClient();

  // Reference to the screen's title/key constants.
  const screenCopy = LOGIN_SCREEN_COPY;

  // Localization function `t` for translating UI strings.
  const { t } = useTranslation();

  // If the user is currently logged out, read which guest broker ID they were viewing (if any).
  const requestedLoggedOutBrokerId = useUserPreferences((state) =>
    state.isLoggedIn ? '' : state.brokerId,
  );

  // State holding the user's typed trading Account / Login ID.
  const [accountId, setAccountId] = useState('');

  // State holding the user's typed account password.
  const [password, setPassword] = useState('');

  // State controlling whether the password text is visible (true) or masked with dots (false).
  const [showPassword, setShowPassword] = useState(false);

  // State controlling optional/challenge-triggered 2FA TOTP / recovery code entry during login.
  const [otpCode, setOtpCode] = useState('');
  const [showOtpField, setShowOtpField] = useState(false);
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpErrorMessage, setOtpErrorMessage] = useState('');

  // State controlling the "Remember me" checkbox (defaults to true so credentials save securely).
  const [savePassword, setSavePassword] = useState(true);

  // State controlling whether the LOGIN button shows a loading spinner.
  const [isLoading, setIsLoading] = useState(false);

  // State holding the currently typed or selected Broker ID text.
  const [brokerId, setBrokerId] = useState('');

  // State holding the normalized server URL for the selected broker.
  const [brokerServerUrl, setBrokerServerUrl] = useState('');

  // State holding the logo image URL for the selected broker.
  const [brokerLogoUrl, setBrokerLogoUrl] = useState('');

  // Map of logo URLs that failed to load so we seamlessly fall back to broker initials instead of a broken image.
  const [brokerLogoFailed, setBrokerLogoFailed] = useState<Record<string, boolean>>({});

  // Picker open state lives outside this component so opening the sheet does
  // not re-render the whole login form (see loginBrokerPicker.tsx).
  const [brokerPickerStore] = useState(createLoginBrokerPickerStore);

  // Warning text shown under the Broker Server box if the "/health" check fails.
  const [brokerHealthWarning, setBrokerHealthWarning] = useState('');

  // True while a "/health" probe request is actively running for the selected broker.
  const [isBrokerHealthChecking, setIsBrokerHealthChecking] = useState(false);

  // Stores the exact normalized server URL whose "/health" probe most recently succeeded.
  const [healthVerifiedBrokerServerUrl, setHealthVerifiedBrokerServerUrl] = useState('');

  // Becomes true once SecureStore has been checked on mount for saved login credentials.
  const [savedCredentialsChecked, setSavedCredentialsChecked] = useState(false);

  // State controlling the centered Success / Error popup modal overlay.
  const [modalState, setModalState] = useState<{ visible: boolean; type: 'success' | 'error'; title: string; message: string; }>({ visible: false, type: 'success', title: '', message: '' });

  // Current theme mode ('dark' or 'light').
  const themeMode = useThemeMode();

  // Active theme color palette object.
  const T = useTheme();

  // Convenience boolean: true when dark mode is active.
  const isDark = themeMode === 'dark';

  // Device safe-area insets (top status bar, bottom home bar, side cutouts).
  const insets = useSafeAreaInsets();

  // Live window width, height, and accessibility font scale.
  const { width, height, fontScale } = useWindowDimensions();

  // Recompute the screen's StyleSheet only when theme colors, safe-area insets, width, or fontScale change.
  const styles = useMemo(() => makeStyles(T, isDark, insets, width, fontScale), [T, isDark, insets, width, fontScale]);

  // Synchronous ref lock preventing two login HTTP requests from running at the exact same time.
  const loginRequestInFlightRef = useRef(false);

  // Ref tracking whether this component is still mounted so async callbacks never update unmounted state.
  const loginMountedRef = useRef(true);

  // Ref holding the active login attempt's session-commit ticket and AbortController so unmount can cancel both.
  const activeLoginAttemptRef = useRef<{
    authorization: BrokerSessionCommitAuthorization;
    controller: AbortController;
  } | null>(null);
  const investorLoginConfirm = useInvestorReadOnlyLoginConfirm();

  // Synchronous ref lock preventing rapid double-touches on the LOGIN button within 120 ms.
  const loginSubmitPressGuardRef = useRef(false);

  // Timer ref used to release `loginSubmitPressGuardRef` after LOGIN_SUBMIT_PRESS_GUARD_MS.
  const loginSubmitPressGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Synchronous mirror of the latest Broker ID text (avoids stale React state if user taps LOGIN before re-render).
  const brokerIdValueRef = useRef<string | null>(null);

  // Synchronous mirror of the latest Broker Server URL.
  const brokerServerUrlValueRef = useRef<string | null>(null);

  // Synchronous mirror of the latest Broker Logo URL.
  const brokerLogoUrlValueRef = useRef<string | null>(null);

  // Synchronous mirror of the latest typed Login ID text.
  const accountIdValueRef = useRef<string | null>(null);

  // Synchronous mirror of the latest typed Password text.
  const passwordValueRef = useRef<string | null>(null);

  // Synchronous mirror and refs for the optional/challenged 2FA OTP input.
  const otpCodeValueRef = useRef<string | null>(null);
  const otpFieldRef = useRef<View>(null);
  const otpInputRef = useRef<TextInput>(null);

  // Ref to the main form ScrollView so we can programmatically scroll focused inputs above the keyboard.
  const loginScrollRef = useRef<ScrollView>(null);

  // Ref to the Broker Server field wrapper View for measuring its screen position.
  const brokerFieldRef = useRef<View>(null);

  // Ref to the Login ID field wrapper View for measuring its screen position.
  const loginIdFieldRef = useRef<View>(null);

  // Ref to the Password field wrapper View for measuring its screen position.
  const passwordFieldRef = useRef<View>(null);
  const accountIdInputRef = useRef<TextInput>(null);
  const passwordInputRef = useRef<TextInput>(null);
  const autofillReset = useAutofillHighlightReset<'accountId' | 'password'>({
    fields: ['accountId', 'password'],
    values: { accountId, password },
    disabled: isLoading || Platform.OS === 'web',
    enableEmptyShield: Platform.OS === 'android',
    blurField: (field) => {
      (field === 'password' ? passwordInputRef : accountIdInputRef).current?.blur();
    },
  });

  // Ref pointing to whichever field View currently has keyboard focus (or null if none).
  const focusedFieldRef = useRef<View | null>(null);

  // Tracks the ScrollView's current vertical scroll offset `y` in pixels.
  const loginScrollOffsetRef = useRef(0);

  // Stores the pending requestAnimationFrame ID when scheduling a keyboard-visibility scroll check.
  const keyboardScrollFrameRef = useRef<number | null>(null);

  // Callback that measures the currently focused input against the open keyboard and scrolls it into view if covered.
  const keepFocusedFieldVisible = useCallback(() => {
    // Cancel any previously queued frame check so we only measure once on the latest layout frame.
    if (keyboardScrollFrameRef.current !== null) {
      cancelAnimationFrame(keyboardScrollFrameRef.current);
    }

    // Wait for native resize/keyboard-avoidance layout before measuring. This
    // also handles switching from the numeric Login ID keyboard to Password.
    keyboardScrollFrameRef.current = requestAnimationFrame(() => {
      // Clear the frame ref now that the callback is executing.
      keyboardScrollFrameRef.current = null;

      // Read the ScrollView instance, the focused field View, and the current on-screen keyboard rectangle.
      const scroll = loginScrollRef.current;
      const field = focusedFieldRef.current;
      const keyboard = Keyboard.metrics();

      // If there is no scroll container, no focused field, or the keyboard isn't open, no scrolling is needed.
      if (!scroll || !field || !keyboard) return;

      // Measure where the ScrollView viewport sits in window coordinates.
      scroll.getNativeScrollRef()?.measureInWindow((_x, viewportTop, _width, viewportHeight) => {
        // Measure where the focused input box sits in window coordinates.
        field.measureInWindow((_fieldX, fieldTop, _fieldWidth, fieldHeight) => {
          // Abort if focus moved to another field or the ScrollView changed while measuring.
          if (focusedFieldRef.current !== field || loginScrollRef.current !== scroll) return;

          // Read the current vertical scroll offset.
          const scrollOffset = loginScrollOffsetRef.current;

          // Calculate the target scroll offset needed to keep the focused input comfortably above the keyboard top.
          const nextOffset = resolveLoginFieldScrollOffset({
            fieldTop, fieldHeight, viewportTop, viewportHeight,
            keyboardTop: keyboard.screenY, scrollOffset,
          });

          // Only trigger a smooth scroll if the required adjustment is more than 1 pixel.
          if (Math.abs(nextOffset - scrollOffset) > 1) {
            scroll.scrollTo({ y: nextOffset, animated: true });
          }
        });
      });
    });
  }, []);

  // Helper called by each TextInput's `onFocus` to record the focused field View and scroll it above the keyboard.
  const focusLoginField = (field: View | null) => {
    focusedFieldRef.current = field;
    keepFocusedFieldVisible();
  };

  // Subscribe to keyboard show and frame-change events so opening or resizing the keyboard keeps the active input visible.
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', keepFocusedFieldVisible);
    const change = Keyboard.addListener('keyboardDidChangeFrame', keepFocusedFieldVisible);

    // Clean up keyboard listeners and any pending animation frame on unmount.
    return () => {
      show.remove();
      change.remove();
      if (keyboardScrollFrameRef.current !== null) {
        cancelAnimationFrame(keyboardScrollFrameRef.current);
      }
    };
  }, [keepFocusedFieldVisible]);

  // Monotonically increasing counter used to ignore results from outdated broker "/health" probes.
  const brokerHealthProbeRef = useRef(0);

  // Tracks the currently running "/health" probe promise so duplicate callers for the same URL share one request.
  const brokerHealthInFlightRef = useRef<{ url: string; probeId: number; promise: Promise<boolean> } | null>(null);

  // Holds the timer ID for automatic background retry of a failed "/health" check.
  const brokerHealthReprobeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Counts how many consecutive health retry attempts have been made for the current broker URL (for backoff timing).
  const brokerHealthReprobeAttemptRef = useRef(0);

  // Remembers which server URL the retry counter currently belongs to.
  const brokerHealthReprobeUrlRef = useRef('');

  // Synchronous ref holding the normalized server URL of the currently selected broker option.
  const selectedBrokerServerUrlRef = useRef('');

  // Synchronous ref holding the exact server URL whose "/health" check has already passed.
  const healthVerifiedBrokerServerUrlRef = useRef('');

  // Tracks which broker server URL has already been pre-warmed by the mount/selection effect.
  const warmedBrokerServerUrlRef = useRef('');

  // Remembers whether saved credentials were found in SecureStore so dev/guest defaults don't overwrite them.
  const hasSavedCredentialsRef = useRef(false);

  // Tracks whether the user manually typed a password for the current login ID so autofill won't clobber it.
  const userEditedPasswordRef = useRef(false);

  // Tracks the last broker key for which saved credentials were resolved so picker switches autofill cleanly.
  const lastAutofilledBrokerKeyRef = useRef('');

  // Ensures __DEV__ test login prefill only runs at most once per screen mount.
  const hasAppliedDevDefaultsRef = useRef(false);

  // Ensures the initial logged-out public demo broker default is applied at most once and never overrides user edits.
  const hasResolvedLoggedOutBrokerDefaultRef = useRef(false);

  // Fetch the active list of broker servers from the broker directory via React Query.
  const {
    data: brokerServers = [],
    isLoading: isBrokerServersLoading,
    isFetching: isBrokerServersFetching,
    isError: isBrokerServersError,
    error: brokerServersError,
    refetch: refetchBrokerServers,
  } = useBrokerServers(true);

  // On initial mount, check SecureStore (`rtx5_saved_login`, then per-account saved credentials)
  // and fill in remembered credentials without overwriting anything the user already typed.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const val = await getSecureItemAsync(screenCopy.savedLoginKey);
        if (cancelled) return;

        let parsedBroker = '';
        let parsedServerUrl = '';
        let parsedLogoUrl = '';
        let parsedLogin = '';
        let parsedPass = '';

        if (val) {
          try {
            const parsed = JSON.parse(val);
            parsedBroker = typeof parsed?.broker === 'string' ? parsed.broker.trim() : '';
            parsedServerUrl = typeof parsed?.server_url === 'string' ? parsed.server_url.trim() : '';
            parsedLogoUrl = typeof parsed?.logo_url === 'string' ? parsed.logo_url.trim() : '';
            parsedLogin = parsed?.login != null ? String(parsed.login).trim() : '';
            parsedPass = typeof parsed?.pass === 'string' ? parsed.pass : '';
          } catch {
            // ignore malformed JSON
          }
        }

        // If `rtx5_saved_login` had login+broker without password (or was absent), resolve
        // from per-account SecureStore credentials so returning users still get autofill.
        if (!parsedPass) {
          if (parsedBroker && parsedLogin) {
            const accountPass = await getSavedAccountPassword(parsedBroker, parsedLogin).catch(() => null);
            if (cancelled) return;
            if (accountPass) {
              parsedPass = accountPass;
            }
          }
          if (!parsedPass) {
            const fallback = await resolveSavedCredentialsForBroker(parsedBroker || undefined).catch(() => null);
            if (cancelled) return;
            if (fallback) {
              parsedBroker = fallback.brokerId;
              parsedServerUrl = fallback.serverUrl || parsedServerUrl;
              parsedLogoUrl = fallback.logoUrl || parsedLogoUrl;
              parsedLogin = fallback.login;
              parsedPass = fallback.password;
            }
          }
        }

        if (parsedBroker || parsedLogin || parsedPass) {
          hasSavedCredentialsRef.current = true;
          if (parsedBroker && !brokerIdValueRef.current) {
            lastAutofilledBrokerKeyRef.current = normalizeBrokerKey(parsedBroker);
            brokerIdValueRef.current = parsedBroker;
            setBrokerId(parsedBroker);
          }
          if (parsedServerUrl && !brokerServerUrlValueRef.current) {
            const normalizedServerUrl = normalizeBrokerServerUrl(parsedServerUrl);
            brokerServerUrlValueRef.current = normalizedServerUrl || null;
            if (normalizedServerUrl) {
              setBrokerServerUrl(normalizedServerUrl);
            }
          }
          if (parsedLogoUrl && !brokerLogoUrlValueRef.current) {
            brokerLogoUrlValueRef.current = parsedLogoUrl;
            setBrokerLogoUrl(parsedLogoUrl);
          }
          if (parsedLogin && !accountIdValueRef.current) {
            accountIdValueRef.current = parsedLogin;
            setAccountId(parsedLogin);
          }
          if (parsedPass && !passwordValueRef.current && !userEditedPasswordRef.current) {
            passwordValueRef.current = parsedPass;
            setPassword(parsedPass);
          }
          setSavePassword(true);
        }
      } finally {
        if (!cancelled) {
          setSavedCredentialsChecked(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [screenCopy.savedLoginKey, savedAccountsHydrated]);

  // Track mount status and clean up in-flight requests, commit tickets, and timers if the user leaves the screen.
  useEffect(() => {
    loginMountedRef.current = true;

    return () => {
      // Mark screen unmounted so late async callbacks exit quietly.
      loginMountedRef.current = false;

      // Abort any in-flight HTTP login request and release its session-commit authorization ticket.
      const activeAttempt = activeLoginAttemptRef.current;
      activeAttempt?.controller.abort();
      cancelBrokerSessionCommitAuthorization(activeAttempt?.authorization);
      activeLoginAttemptRef.current = null;
      otpCodeValueRef.current = null;

      // Clear the double-tap press guard timer if active.
      if (loginSubmitPressGuardTimerRef.current) {
        clearTimeout(loginSubmitPressGuardTimerRef.current);
        loginSubmitPressGuardTimerRef.current = null;
      }

      // Clear any scheduled broker "/health" retry timer if active.
      if (brokerHealthReprobeTimerRef.current) {
        clearTimeout(brokerHealthReprobeTimerRef.current);
        brokerHealthReprobeTimerRef.current = null;
      }
    };
  }, []);

  // Helper that cancels any pending "/health" retry timer and optionally resets the backoff attempt counter to 0.
  const clearBrokerHealthReprobe = useCallback((resetAttempts = false) => {
    if (brokerHealthReprobeTimerRef.current) {
      clearTimeout(brokerHealthReprobeTimerRef.current);
      brokerHealthReprobeTimerRef.current = null;
    }

    if (resetAttempts) {
      brokerHealthReprobeAttemptRef.current = 0;
    }
  }, []);

  // Helper that clears the "health verified" status when switching to a different, unverified broker server.
  const clearBrokerHealthVerification = useCallback(() => {
    healthVerifiedBrokerServerUrlRef.current = '';
    setHealthVerifiedBrokerServerUrl('');
    setIsBrokerHealthChecking(false);
  }, []);

  // Pings the selected broker's "/health" endpoint to warm up the connection and verify the server is reachable.
  const probeBrokerHealth = useCallback(async (serverUrl: string): Promise<boolean> => {
    // Normalize the server URL first; if empty/invalid, clear health state and return false.
    const normalizedServerUrl = normalizeBrokerServerUrl(serverUrl);
    if (!normalizedServerUrl) {
      brokerHealthProbeRef.current += 1;
      clearBrokerHealthVerification();
      setIsBrokerHealthChecking(false);
      setBrokerHealthWarning('');

      return false;
    }

    // Already verified for this host — never clear the green light or block LOGIN.
    if (healthVerifiedBrokerServerUrlRef.current === normalizedServerUrl) {
      setBrokerHealthWarning('');
      setIsBrokerHealthChecking(false);
      return true;
    }

    // Join a probe that is still running for this exact host instead of
    // superseding it (submit right after a picker selection, or a re-probe
    // timer firing while the pre-warm probe is in flight).
    const inFlight = brokerHealthInFlightRef.current;
    if (
      inFlight
      && inFlight.url === normalizedServerUrl
      && inFlight.probeId === brokerHealthProbeRef.current
    ) {
      return inFlight.promise;
    }

    // Advance the probe generation counter so any older probe result is ignored.
    const probeId = brokerHealthProbeRef.current + 1;
    brokerHealthProbeRef.current = probeId;

    // Cancel any pending retry timer before starting this fresh probe.
    clearBrokerHealthReprobe();

    // Do not clear a prior verification until this probe fails. Clearing on
    // every re-warm disabled LOGIN mid-flight while health was re-checked.
    setIsBrokerHealthChecking(true);
    setBrokerHealthWarning('');

    // Start the async "/health" network check and store its promise for deduplication.
    const probe = (async (): Promise<boolean> => {
      try {
        // Call GET {serverUrl}/health (warms DNS + TCP + TLS for the upcoming login POST).
        await checkBrokerServerHealth(normalizedServerUrl);

        // Only apply the success result if no newer broker selection/probe started meanwhile.
        if (brokerHealthProbeRef.current === probeId) {
          healthVerifiedBrokerServerUrlRef.current = normalizedServerUrl;
          setHealthVerifiedBrokerServerUrl(normalizedServerUrl);
          setBrokerHealthWarning('');
          brokerHealthReprobeAttemptRef.current = 0;

          return true;
        }
      } catch {
        // If the health check failed and this probe is still current, show a warning and schedule a retry.
        if (brokerHealthProbeRef.current === probeId) {
          clearBrokerHealthVerification();
          setBrokerHealthWarning(t('Selected broker is unavailable'));
          scheduleBrokerHealthReprobe(normalizedServerUrl);
        }
      } finally {
        // Turn off the "Checking broker server..." indicator if this is still the latest probe.
        if (brokerHealthProbeRef.current === probeId) {
          setIsBrokerHealthChecking(false);
        }

        // Clear the in-flight deduplication slot when this probe finishes.
        if (brokerHealthInFlightRef.current?.probeId === probeId) {
          brokerHealthInFlightRef.current = null;
        }
      }

      return false;
    })();

    // Save the running probe promise so concurrent callers for the same URL can await it.
    brokerHealthInFlightRef.current = { url: normalizedServerUrl, probeId, promise: probe };

    return probe;
  }, [clearBrokerHealthReprobe, clearBrokerHealthVerification, t]);

  // Keep a mutable ref to the latest `probeBrokerHealth` callback so retry timers always invoke the freshest version.
  const probeBrokerHealthRef = useRef(probeBrokerHealth);
  probeBrokerHealthRef.current = probeBrokerHealth;

  // Declared as a function so probeBrokerHealth above can schedule it; it only
  // touches refs, so the latest probe callback is read through a ref.
  function scheduleBrokerHealthReprobe(serverUrl: string) {
    // Cancel any existing retry timer before scheduling a new one.
    clearBrokerHealthReprobe();

    // Do not schedule timers if the login screen has already unmounted.
    if (!loginMountedRef.current) {
      return;
    }

    // A different host starts its own backoff from the first (2 s) step.
    if (brokerHealthReprobeUrlRef.current !== serverUrl) {
      brokerHealthReprobeUrlRef.current = serverUrl;
      brokerHealthReprobeAttemptRef.current = 0;
    }

    // Pick the backoff delay (2s, 4s, 8s, or max 15s) based on how many attempts we have already made.
    const attempt = brokerHealthReprobeAttemptRef.current;
    brokerHealthReprobeAttemptRef.current = attempt + 1;
    const delayMs = BROKER_HEALTH_REPROBE_DELAYS_MS[
      Math.min(attempt, BROKER_HEALTH_REPROBE_DELAYS_MS.length - 1)
    ];

    // Schedule the background "/health" re-probe after `delayMs` milliseconds.
    brokerHealthReprobeTimerRef.current = setTimeout(() => {
      brokerHealthReprobeTimerRef.current = null;

      // Skip re-probing if the screen unmounted, the user switched brokers, or this host is already verified.
      if (
        !loginMountedRef.current
        || selectedBrokerServerUrlRef.current !== serverUrl
        || healthVerifiedBrokerServerUrlRef.current === serverUrl
      ) {
        return;
      }

      // Run the health check again automatically in the background.
      void probeBrokerHealthRef.current(serverUrl);
    }, delayMs);
  }

  const resetOtpChallengeState = useCallback(() => {
    otpCodeValueRef.current = null;
    setOtpCode('');
    setOtpRequired(false);
    setShowOtpField(false);
    setOtpErrorMessage('');
  }, []);

  // Updates the Broker ID field when the user types directly into the Broker Server TextInput.
  const updateBrokerId = (value: string) => {
    hasResolvedLoggedOutBrokerDefaultRef.current = true;

    // Mark the initial guest/demo default resolved above so user typing is never overwritten.
    // onEndEditing re-sends the unchanged text on blur. Keep the selected
    // broker's health result: wiping it here left LOGIN disabled with no
    // re-probe, because the selected broker (and the pre-warm effect) did not
    // change.
    if (normalizeBrokerKey(value) === normalizeBrokerKey(brokerIdValueRef.current ?? brokerId)) {
      brokerIdValueRef.current = value;
      setBrokerId(value);
      return;
    }

    // Because the user typed a different Broker ID, invalidate previous health checks and clear old server/logo URLs.
    resetOtpChallengeState();
    brokerHealthProbeRef.current += 1;
    clearBrokerHealthReprobe(true);
    clearBrokerHealthVerification();
    brokerIdValueRef.current = value;
    setBrokerId(value);
    brokerServerUrlValueRef.current = null;
    brokerLogoUrlValueRef.current = null;
    setBrokerServerUrl('');
    setBrokerLogoUrl('');
    setBrokerHealthWarning('');
  };

  // Applies a complete broker option (ID, server URL, logo URL) and starts its "/health" check immediately.
  const selectBrokerOption = useCallback((option: LoginBrokerOption) => {
    const previousBrokerKey = normalizeBrokerKey(brokerIdValueRef.current ?? '');
    if (previousBrokerKey && previousBrokerKey !== normalizeBrokerKey(option.brokerId)) {
      resetOtpChallengeState();
    }

    // Normalize the chosen broker's server URL and store ID/URL/logo in both synchronous refs and state.
    const nextServerUrl = normalizeBrokerServerUrl(option.serverUrl);
    brokerIdValueRef.current = option.brokerId;
    brokerServerUrlValueRef.current = option.serverUrl;
    brokerLogoUrlValueRef.current = option.logoUrl;
    setBrokerId(option.brokerId);
    setBrokerServerUrl(option.serverUrl);
    setBrokerLogoUrl(option.logoUrl);

    // Same already-verified broker — skip clear/re-probe so LOGIN stays ready.
    if (
      nextServerUrl
      && healthVerifiedBrokerServerUrlRef.current === nextServerUrl
    ) {
      warmedBrokerServerUrlRef.current = option.serverUrl;
      setBrokerHealthWarning('');
      return;
    }

    // For a newly selected server URL, reset old probe state and fire a fresh "/health" probe right away.
    brokerHealthProbeRef.current += 1;
    clearBrokerHealthReprobe(true);
    clearBrokerHealthVerification();
    warmedBrokerServerUrlRef.current = option.serverUrl;
    void probeBrokerHealth(option.serverUrl);
  }, [clearBrokerHealthReprobe, clearBrokerHealthVerification, probeBrokerHealth, resetOtpChallengeState]);

  // Wrapper called when the user picks a broker row from the dropdown sheet (also locks out initial guest defaults
  // and pre-fills saved credentials for that broker when available).
  const selectBrokerOptionFromPicker = useCallback((option: LoginBrokerOption) => {
    hasResolvedLoggedOutBrokerDefaultRef.current = true;
    selectBrokerOption(option);
    const nextBrokerKey = normalizeBrokerKey(option.brokerId);
    if (lastAutofilledBrokerKeyRef.current !== nextBrokerKey) {
      lastAutofilledBrokerKeyRef.current = nextBrokerKey;
      userEditedPasswordRef.current = false;
      void resolveSavedCredentialsForBroker(option.brokerId).then((saved) => {
        if (!loginMountedRef.current) return;
        if (normalizeBrokerKey(brokerIdValueRef.current ?? '') !== nextBrokerKey) return;
        if (saved) {
          accountIdValueRef.current = saved.login;
          passwordValueRef.current = saved.password;
          setAccountId(saved.login);
          setPassword(saved.password);
          setSavePassword(true);
        }
      }).catch(() => undefined);
    }
  }, [selectBrokerOption]);

  // Updates both the synchronous ref and React state whenever the Login ID TextInput changes.
  const updateAccountId = (value: string) => {
    if (value.trim() !== (accountIdValueRef.current ?? accountId).trim()) {
      userEditedPasswordRef.current = false;
      resetOtpChallengeState();
    }
    accountIdValueRef.current = value;
    setAccountId(value);
    autofillReset.handleFieldChange('accountId', value);
  };

  // Updates both the synchronous ref and React state for the 2FA OTP / recovery code input.
  const updateOtpCode = (value: string) => {
    otpCodeValueRef.current = value;
    setOtpCode(value);
    if (otpErrorMessage) {
      setOtpErrorMessage('');
    }
  };

  // Updates both the synchronous ref and React state whenever the Password TextInput changes.
  const updatePassword = (value: string) => {
    userEditedPasswordRef.current = value.length > 0;
    passwordValueRef.current = value;
    setPassword(value);
    autofillReset.handleFieldChange('password', value);
  };

  // Automatically fill the saved password when the user enters a previously saved Login ID
  // for the currently selected broker (unless they have already edited the password manually).
  useEffect(() => {
    const trimmedBroker = brokerId.trim();
    const trimmedLogin = accountId.trim();
    if (!savedCredentialsChecked || !trimmedBroker || !trimmedLogin || userEditedPasswordRef.current) {
      return;
    }
    let cancelled = false;
    void getSavedAccountPassword(trimmedBroker, trimmedLogin).then((savedPass) => {
      if (cancelled || !savedPass || userEditedPasswordRef.current) return;
      if ((accountIdValueRef.current ?? accountId).trim() !== trimmedLogin) return;
      if ((brokerIdValueRef.current ?? brokerId).trim().toLowerCase() !== trimmedBroker.toLowerCase()) return;
      if (passwordValueRef.current === savedPass) return;
      passwordValueRef.current = savedPass;
      setPassword(savedPass);
      setSavePassword(true);
    }).catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [savedCredentialsChecked, brokerId, accountId]);

  // Captures any final native IME/keyboard text committed when the Broker Server TextInput loses focus.
  const updateBrokerIdFromEndEditing = (
    event: NativeSyntheticEvent<TextInputEndEditingEventData>,
  ) => {
    updateBrokerId(event.nativeEvent.text);
  };

  // Captures any final native keyboard text committed when the Login ID TextInput loses focus.
  const updateAccountIdFromEndEditing = (
    event: NativeSyntheticEvent<TextInputEndEditingEventData>,
  ) => {
    updateAccountId(event.nativeEvent.text);
  };

  // Captures any final native keyboard text committed when the Password TextInput loses focus.
  const updatePasswordFromEndEditing = (
    event: NativeSyntheticEvent<TextInputEndEditingEventData>,
  ) => {
    updatePassword(event.nativeEvent.text);
  };

  // Transforms raw broker directory rows into sorted, deduplicated, endpoint-validated picker options.
  const brokerOptions = useMemo<LoginBrokerOption[]>(() => {
    // Build a lowercase Set of pinned broker names (e.g. "metaquotes ltd.") so they sort first.
    const pinnedBrokerNames = new Set(PINNED_LOGIN_BROKER_NAMES.map((name) => name.toLowerCase()));

    // Filter out disabled or blank-ID brokers, then sort pinned brokers first and the rest alphabetically.
    const rows = [...brokerServers]
      .filter((broker: BrokerServer) => broker.enabled !== false && !!broker.broker_id?.trim())
      .sort((a, b) => {
        const aName = a.broker_name?.trim() || a.broker_id;
        const bName = b.broker_name?.trim() || b.broker_id;
        const aPinned = pinnedBrokerNames.has(aName.toLowerCase()) ? 0 : 1;
        const bPinned = pinnedBrokerNames.has(bName.toLowerCase()) ? 0 : 1;
        if (aPinned !== bPinned) return aPinned - bPinned;
        const byName = aName.localeCompare(bName);
        if (byName !== 0) return byName;

        return a.id - b.id;
      });

    // Track seen normalized broker keys so duplicate directory rows for the same broker ID are skipped.
    const seen = new Set<string>();
    const options: LoginBrokerOption[] = [];

    // Validate each broker row's REST + WebSocket endpoints before allowing it in the login picker.
    for (const broker of rows) {
      const resolution = resolveBrokerEndpointSet(broker);
      if (!resolution.ok) continue;
      const exactServerUrl = normalizeBrokerServerUrl(broker.server_url);

      // Handoff: keep exact directory server_url; REST is {server_url}/api/v2.
      if (
        !exactServerUrl
        || !isBrokerServerUrlForApiBase(exactServerUrl, resolution.endpoints.apiBase)
      ) {
        continue;
      }

      const brokerIdValue = broker.broker_id.trim();
      const key = normalizeBrokerKey(brokerIdValue);
      if (seen.has(key)) continue;
      seen.add(key);

      // Push the validated broker option into our clean picker list.
      options.push({
        key,
        brokerId: brokerIdValue,
        brokerName: broker.broker_name?.trim() || brokerIdValue,
        serverUrl: exactServerUrl,
        logoUrl: broker.logo_url?.trim() || '',
        region: broker.region?.trim() || '',
        protocol: broker.protocol?.trim() || '',
        endpoints: resolution.endpoints,

        // Branding may use the exact host that already passed the rich-record
        // validator. Never infer a domain from a broker name or identifier.
        domain: resolution.endpoints.servicesDomain,
      });
    }

    return options;
  }, [brokerServers]);

  // Finds the validated directory option matching whatever Broker ID is currently entered/selected.
  const selectedBrokerOption = useMemo(() => {
    const selectedKey = normalizeBrokerKey(brokerId);
    if (!selectedKey) return undefined;
    return brokerOptions.find((option) => option.key === selectedKey);
  }, [brokerId, brokerOptions]);

  // One-time initial default: if the user opened Login from the public Orrnn Demo guest feed
  // and has no saved credentials, preselect Orrnn V2. Never overwrite loaded saved credentials.
  useEffect(() => {
    if (
      hasSavedCredentialsRef.current ||
      hasResolvedLoggedOutBrokerDefaultRef.current ||
      !savedCredentialsChecked ||
      requestedLoggedOutBrokerId !== ORRNN_DEMO_PUBLIC_BROKER_ID
    ) {
      return;
    }

    // Look up the validated Orrnn V2 public demo login broker option in the loaded directory.
    const publicDemoOption = brokerOptions.find(
      (option) =>
        option.brokerId === ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID
        && option.serverUrl === ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL,
    );

    if (!publicDemoOption) {
      return;
    }

    // This is an initial default, not a broker lock. Once it resolves, later
    // picker or text-input changes remain fully user-controlled.
    hasResolvedLoggedOutBrokerDefaultRef.current = true;
    if (brokerId === publicDemoOption.brokerId) {
      return;
    }

    // The logged-out Demo market is served by Orrnn V2. Authenticate against
    // that validated broker route, not the offline legacy orrnn-demo host.
    // Clear credentials from any previously selected broker.
    selectBrokerOption(publicDemoOption);
    accountIdValueRef.current = '';
    passwordValueRef.current = '';
    setAccountId('');
    setPassword('');
  }, [
    brokerId,
    brokerOptions,
    requestedLoggedOutBrokerId,
    savedCredentialsChecked,
    selectBrokerOption,
  ]);

  // Resolve the active server URL and logo URL from explicit state or the matched directory option.
  const selectedBrokerServerUrl = brokerServerUrl || selectedBrokerOption?.serverUrl || '';
  const selectedBrokerLogoUrl = brokerLogoUrl || selectedBrokerOption?.logoUrl || '';

  // Use the verified broker logo URL directly (Clearbit Logo API was permanently sunset).
  const selectedBrokerLogoUri = selectedBrokerLogoUrl || '';

  // Check whether the resolved logo image URL previously errored when loading.
  const selectedBrokerLogoFailed = selectedBrokerLogoUri ? Boolean(brokerLogoFailed[selectedBrokerLogoUri]) : false;

  // Compute 2-letter fallback initials (e.g. "MQ") shown whenever no logo image is available.
  const selectedBrokerInitials = formatLoginBrokerInitials(
    selectedBrokerOption?.brokerName || brokerId || t('Broker'),
  );

  // True while the broker directory query is initially loading or refreshing.
  const isBrokerDirectoryBusy = isBrokerServersLoading || isBrokerServersFetching;

  // True if the directory finished loading/fetching and still returned zero usable brokers.
  const isBrokerDirectoryUnavailable = !isBrokerDirectoryBusy && brokerOptions.length === 0;

  // Translate technical directory fetch errors into clear, actionable instructions for the user.
  const brokerDirectoryFailureMessage = useMemo(() => {
    if (!isBrokerServersError) return '';

    const message = brokerServersError instanceof Error
      ? brokerServersError.message
      : '';

    if (/not configured/i.test(message)) {
      return t('Broker directory configuration is missing. Reload after correcting the local app configuration.');
    }

    if (/timed out|abort/i.test(message)) {
      return t('Broker list request timed out. Check this device\'s internet connection and retry.');
    }

    if (/network|fetch|connection/i.test(message)) {
      return t('Unable to reach the broker directory. Check this device\'s internet connection and retry.');
    }

    if (/broker list unavailable/i.test(message)) {
      return t('Broker list unavailable. The broker directory returned an unexpected response. Retry or contact support.');
    }

    if (/contract|invalid json|schema/i.test(message)) {
      return t('Broker directory returned invalid data. Retry or contact support.');
    }

    return t('Broker list could not be loaded. Retry before login.');
  }, [brokerServersError, isBrokerServersError, t]);

  // Pre-warm the broker connection (DNS + TCP + TLS) as soon as the screen
  // knows which server the login POST will target. With saved credentials the
  // submit press otherwise pays the full handshake on a cold socket (~0.3-1s
  // on mobile networks). The health probe hits the same host:port, so the OS
  // connection pool keeps the socket hot for the login request — measured to
  // cut POST /auth/login from ~1.1s to ~0.4s — and any "broker temporarily
  // unavailable" warning surfaces while the user is still typing instead of
  // after they press LOGIN.
  useEffect(() => {
    if (!savedCredentialsChecked) {
      return;
    }

    const serverUrl = normalizeBrokerServerUrl(selectedBrokerOption?.serverUrl || '');
    if (!serverUrl) {
      brokerHealthProbeRef.current += 1;
      warmedBrokerServerUrlRef.current = '';
      clearBrokerHealthReprobe(true);
      clearBrokerHealthVerification();
      setIsBrokerHealthChecking(false);

      return;
    }

    // Only drop a verification that belongs to a different host. Clearing
    // unconditionally also reset "Checking broker server..." while the probe
    // started by a picker selection was still running.
    if (
      healthVerifiedBrokerServerUrlRef.current
      && healthVerifiedBrokerServerUrlRef.current !== serverUrl
    ) {
      clearBrokerHealthVerification();
    }

    if (warmedBrokerServerUrlRef.current === serverUrl) {
      return;
    }

    warmedBrokerServerUrlRef.current = serverUrl;
    void probeBrokerHealth(serverUrl);
    if (selectedBrokerOption?.brokerId) {
      void switchTcpBroker({
        brokerId: selectedBrokerOption.brokerId,
        name: selectedBrokerOption.brokerName,
        tcpAddr: selectedBrokerOption.endpoints?.tcpAddr,
      });
    }
  }, [savedCredentialsChecked, selectedBrokerOption, clearBrokerHealthReprobe, clearBrokerHealthVerification, probeBrokerHealth]);

  // Pre-scrub retired legacy SecureStore keys once when Login opens so iOS Keychain
  // does not serialize 7 redundant SecItemDelete XPC calls during login session commit.
  useEffect(() => {
    void clearLegacyAuthSessionCredentials().catch(() => undefined);
  }, []);

  // Validates whether a typed/selected Broker ID matches a usable broker in the loaded directory.
  const resolveBrokerSelectionError = useCallback((candidateBrokerId: string, _candidateServerUrl = '') => {
    const candidateKey = normalizeBrokerKey(candidateBrokerId);

    // Do not show a mismatch error while the Broker ID input is still empty.
    if (!candidateKey) {
      return '';
    }

    const matchedBrokerOption = brokerOptions.find((option) => option.key === candidateKey);
    if (matchedBrokerOption) {
      if (!matchedBrokerOption.serverUrl) {
        return getBrokerBackendDomainUnavailableMessage(candidateBrokerId);
      }

      return '';
    }

    // Explain why no match was found (still loading, directory failed, or typed broker ID isn't in the list).
    if (isBrokerDirectoryBusy) {
      return t('Please wait while the broker list loads.');
    }

    if (isBrokerDirectoryUnavailable) {
      return brokerDirectoryFailureMessage
        || t('No available brokers were returned. Retry the broker list before login.');
    }

    return t('Please select your broker from the broker list before login.');
  }, [
    brokerDirectoryFailureMessage,
    brokerOptions,
    isBrokerDirectoryBusy,
    isBrokerDirectoryUnavailable,
    t,
  ]);

  // Compute any current inline error message for the Broker Server field.
  const brokerSelectionError = resolveBrokerSelectionError(
    (brokerIdValueRef.current ?? brokerId).trim(),
    brokerServerUrlValueRef.current || selectedBrokerServerUrl,
  );

  // Normalize the exact server URL from the matched directory option and mirror it into a ref for retry timers.
  const exactSelectedBrokerServerUrl = normalizeBrokerServerUrl(selectedBrokerOption?.serverUrl || '');
  selectedBrokerServerUrlRef.current = exactSelectedBrokerServerUrl;

  // Contract v3: hide sign-up when the selected broker's /broker/config says
  // registration_enabled:false (Trivanta and Orrnn both do).
  const signUpGate = useBrokerSignUpGate(exactSelectedBrokerServerUrl);

  // True only when the currently selected broker's exact server URL has passed its "/health" check.
  const isSelectedBrokerHealthVerified = Boolean(
    exactSelectedBrokerServerUrl
    && healthVerifiedBrokerServerUrl === exactSelectedBrokerServerUrl,
  );

  // Only gate on verified health for the selected host — not on a background
  // re-probe. Waiting on isBrokerHealthChecking blocked LOGIN for seconds even
  // after the host was already confirmed reachable.
  const isLoginSubmitDisabled = isLoading
    || Boolean(brokerSelectionError)
    || !isSelectedBrokerHealthVerified;

  // Keep `brokerServerUrl` and `brokerLogoUrl` synced whenever a typed Broker ID matches a loaded directory option.
  useEffect(() => {
    // Nothing to sync if no valid directory option is matched right now.
    if (!selectedBrokerOption?.serverUrl) {
      return;
    }

    // Read the currently stored server URL and compare it against the directory option's canonical URL and logo.
    const currentServerUrl = normalizeBrokerServerUrl(brokerServerUrlValueRef.current || brokerServerUrl);
    const nextServerUrl = selectedBrokerOption.serverUrl;
    const nextLogoUrl = selectedBrokerOption.logoUrl;

    // Skip state updates if both server URL and logo URL already match.
    if (currentServerUrl === nextServerUrl && brokerLogoUrlValueRef.current === nextLogoUrl) {
      return;
    }

    // Store the canonical broker ID, server URL, and logo URL in both synchronous refs and React state.
    brokerIdValueRef.current = selectedBrokerOption.brokerId;
    brokerServerUrlValueRef.current = nextServerUrl;
    brokerLogoUrlValueRef.current = nextLogoUrl;
    setBrokerServerUrl(nextServerUrl);
    setBrokerLogoUrl(nextLogoUrl);
  }, [brokerLogoUrl, brokerServerUrl, selectedBrokerOption]);

  // In local __DEV__ builds, optionally prefill EXPO_PUBLIC_TEST_* login credentials if no saved credentials exist.
  useEffect(() => {
    if (
      !DEV_LOGIN_PREFILL_ENABLED ||
      !savedCredentialsChecked ||
      hasSavedCredentialsRef.current ||
      hasAppliedDevDefaultsRef.current ||
      brokerId ||
      accountId ||
      password
    ) {
      return;
    }

    // Mark dev defaults applied so we never overwrite anything the developer edits afterward.
    hasAppliedDevDefaultsRef.current = true;

    // Find the test broker in the loaded broker directory.
    const directoryOption = brokerOptions.find(
      (option) => option.brokerId.toLowerCase() === DEV_DEFAULT_LOGIN.brokerId.toLowerCase(),
    );

    if (!directoryOption) return;

    // Select the test broker and populate the test username and password into refs and state.
    selectBrokerOption(directoryOption);
    accountIdValueRef.current = DEV_DEFAULT_LOGIN.username;
    passwordValueRef.current = DEV_DEFAULT_LOGIN.password;
    setAccountId(DEV_DEFAULT_LOGIN.username);
    setPassword(DEV_DEFAULT_LOGIN.password);
  }, [
    accountId,
    brokerId,
    brokerOptions,
    password,
    savedCredentialsChecked,
    selectBrokerOption,
  ]);

  // Build the action rows displayed inside the "Select Broker" bottom sheet.
  const brokerPickerActions = useMemo(() => {
    // When no brokers are available yet, show either a disabled "Loading brokers..." row or a "Retry broker list" row.
    if (brokerOptions.length === 0) {
      const isBusy = isBrokerServersLoading || isBrokerServersFetching;

      return [{
        label: isBusy ? 'Loading brokers...' : 'Retry broker list',
        subtitle: isBusy
          ? t('Please wait while the broker list loads.')
          : brokerDirectoryFailureMessage
          || t('No available brokers were returned. Retry before login.'),
        disabled: isBusy,
        onPress: () => {
          // Re-fetch the broker directory from the server when the user taps Retry.
          void refetchBrokerServers();
        },
      }];
    }

    // Map every validated broker option into a clickable sheet row with name and "id / region / protocol" subtitle.
    return brokerOptions.map((option) => ({
      label: option.brokerName,
      subtitle: formatBrokerOptionSubtitle(option),
      onPress: () => selectBrokerOptionFromPicker(option),
    }));
  }, [
    brokerDirectoryFailureMessage,
    brokerOptions,
    isBrokerServersFetching,
    isBrokerServersLoading,
    refetchBrokerServers,
    t,
    selectBrokerOptionFromPicker,
  ]);

  // Reads the latest committed form values synchronously from refs (falling back to React state) right when LOGIN is tapped.
  const getLoginCredentialsSnapshot = (): LoginCredentialsSnapshot => {
    // Normalize the candidate server URL from ref or derived state.
    const candidateServerUrl = normalizeBrokerServerUrl(
      brokerServerUrlValueRef.current || selectedBrokerServerUrl,
    );

    // Read and trim the latest Broker ID text.
    const candidateBrokerId = (brokerIdValueRef.current ?? brokerId).trim();

    // Match the Broker ID against the validated broker directory options.
    const matchedOption = brokerOptions.find(
      (option) => option.key === normalizeBrokerKey(candidateBrokerId),
    );

    // Return a clean, immutable snapshot of all login credentials and validated endpoints.
    return {
      brokerId: candidateBrokerId,
      serverUrl: isBrokerServerUrlForApiBase(candidateServerUrl, matchedOption?.endpoints.apiBase)
        ? candidateServerUrl
        : '',
      logoUrl: brokerLogoUrlValueRef.current ?? selectedBrokerLogoUrl,
      accountId: (accountIdValueRef.current ?? accountId).trim(),
      password: passwordValueRef.current ?? password,
      otpCode: (otpCodeValueRef.current ?? otpCode).trim(),
      endpoints: matchedOption?.endpoints ?? null,
    };
  };

  // Closes the Success / Error modal popup (and routes to Quotes if it was a success modal).
  const handleModalClose = () => {
    if (modalState.type === 'success') {
      router.replace('/(tabs)/quotes');
    }

    setModalState(prev => ({ ...prev, visible: false }));
  };

  // Core async login workflow: validates inputs, verifies broker health, calls POST /auth/login, commits session, and navigates.
  const handleLogin = async (snapshot: LoginCredentialsSnapshot = getLoginCredentialsSnapshot()) => {
    // Guard against duplicate concurrent login submissions.
    if (loginRequestInFlightRef.current) {
      return;
    }

    // Unpack all fields from the captured credentials snapshot.
    const normalizedBrokerId = snapshot.brokerId;
    const normalizedServerUrl = snapshot.serverUrl;
    const selectedEndpoints = snapshot.endpoints;
    const selectedLogoUrl = snapshot.logoUrl;
    const normalizedAccountId = snapshot.accountId;
    const currentPassword = snapshot.password;
    const currentOtpCode = snapshot.otpCode;

    // Step 1: Ensure a Broker ID was provided; otherwise log to Journal and show an error popup.
    if (!normalizedBrokerId) {
      setIsLoading(false);
      recordAccountJournalEvent('login blocked: broker id missing', { level: 'error' });
      setModalState({ visible: true, type: 'error', title: t('Error'), message: t('Please enter your Broker ID') });

      return;
    }

    // Step 2: Check that the Broker ID matches a valid, loaded broker in the directory.
    const brokerSelectionMessage = resolveBrokerSelectionError(normalizedBrokerId, normalizedServerUrl);
    if (brokerSelectionMessage) {
      setIsLoading(false);
      recordAccountJournalEvent(`login blocked: ${brokerSelectionMessage}`, {
        level: 'error',
        accountLogin: normalizedAccountId,
      });

      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: brokerSelectionMessage,
      });

      return;
    }

    // Step 3: Verify that we have a valid server URL and endpoint set matching the broker's REST API base.
    if (
      !normalizedServerUrl
      || !selectedEndpoints
      || !isBrokerServerUrlForApiBase(normalizedServerUrl, selectedEndpoints.apiBase)
    ) {
      setIsLoading(false);
      recordAccountJournalEvent('login blocked: broker login server unavailable', {
        level: 'error',
        accountLogin: normalizedAccountId,
      });

      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: getBrokerBackendDomainUnavailableMessage(normalizedBrokerId),
      });

      return;
    }

    // Step 4: If the broker's "/health" check hasn't finished yet, await the running (or new) probe now.
    if (healthVerifiedBrokerServerUrlRef.current !== normalizedServerUrl) {
      // "Not verified yet" is not "unavailable": join the probe still running
      // for this exact host (or run one) and only fail closed on a real failure.
      loginRequestInFlightRef.current = true;
      try {
        await probeBrokerHealth(normalizedServerUrl);
      } finally {
        loginRequestInFlightRef.current = false;
      }

      // Stop silently if the screen unmounted while waiting on the health probe.
      if (!loginMountedRef.current) {
        return;
      }
    }

    if (healthVerifiedBrokerServerUrlRef.current !== normalizedServerUrl) {
      const unavailableMessage = t('Selected broker is unavailable');

      // Step 5: If "/health" is still not verified after probing, block login and tell the user the broker is unavailable.
      setIsLoading(false);
      setBrokerHealthWarning(unavailableMessage);
      recordAccountJournalEvent('login blocked: selected broker health not verified', {
        level: 'error',
        accountLogin: normalizedAccountId,
      });

      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: unavailableMessage,
      });

      return;
    }

    // Step 6: Ensure both Login ID and Password were entered.
    if (!normalizedAccountId || !currentPassword) {
      setIsLoading(false);
      recordAccountJournalEvent('login blocked: login id or password missing', {
        level: 'error',
        accountLogin: normalizedAccountId,
      });

      setModalState({ visible: true, type: 'error', title: t('Error'), message: t('Please enter both Login ID and Password') });

      return;
    }

    // Step 7: For the public Orrnn Demo broker, require a positive numeric integer login ID.
    const isOrrnnDemoLogin = normalizedBrokerId === ORRNN_DEMO_PUBLIC_BROKER_ID;
    const numericDemoLogin = isOrrnnDemoLogin ? Number(normalizedAccountId) : null;
    if (
      isOrrnnDemoLogin &&
      (!Number.isSafeInteger(numericDemoLogin) || Number(numericDemoLogin) <= 0)
    ) {
      setIsLoading(false);
      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: t('Please enter a valid numeric demo account login.'),
      });

      return;
    }

    if (otpRequired && !currentOtpCode) {
      const challengePrompt = t('Enter the 6-digit verification code from your authenticator app or a 12-character recovery code.');
      setIsLoading(false);
      setOtpErrorMessage(challengePrompt);
      setModalState({
        visible: true,
        type: 'error',
        title: t('Two-Factor Authentication'),
        message: challengePrompt,
      });
      setTimeout(() => { if (AppState.currentState === 'active') otpInputRef.current?.focus(); }, 0);
      return;
    }

    // Lock in-flight state, reserve an atomic session-commit authorization ticket, and create an AbortController.
    loginRequestInFlightRef.current = true;
    const commitAuthorization = authorizeBrokerSessionCommit();
    const loginAbortController = new AbortController();
    activeLoginAttemptRef.current = {
      authorization: commitAuthorization,
      controller: loginAbortController,
    };

    // Tracks whether we already started navigating away on success (so `finally` doesn't flicker the button spinner).
    let didStartSuccessNavigation = false;

    // Kick the POST before React loading-state re-render work so the network
    // RTT starts in this same touch turn.
    const otpRequestFields = currentOtpCode
      ? {
        otp_code: currentOtpCode,
        totp_code: currentOtpCode,
        code: currentOtpCode,
      }
      : {};
    const loginRequestPromise = loginAPI(
      isOrrnnDemoLogin
        ? {
          login: Number(numericDemoLogin),
          password: currentPassword,
          broker_id: ORRNN_DEMO_PUBLIC_BROKER_ID,
          ...otpRequestFields,
        }
        : {
          username: normalizedAccountId,
          password: currentPassword,

          // broker_id is case-sensitive on the server: send the exact
          // directory value, never the typed/normalized text.
          broker_id: selectedEndpoints.brokerId,
          ...otpRequestFields,
        },
      { serverUrl: normalizedServerUrl, signal: loginAbortController.signal },
    );

    // Show the loading spinner on the LOGIN button and record the attempt in the Terminal Journal.
    setIsLoading(true);
    recordAccountJournalEvent(`login requested for broker ${normalizedBrokerId}`, {
      accountLogin: normalizedAccountId,
    });

    try {
      // Wait for the backend login HTTP response.
      const response: any = await loginRequestPromise;

      if (isLoginOtpRequiredResponse(response)) {
        const challengeMessage = t('Two-factor authentication code is required. Enter your authenticator or recovery code and tap LOGIN again.');
        setOtpRequired(true);
        setShowOtpField(true);
        setOtpErrorMessage(challengeMessage);
        recordAccountJournalEvent(`login 2FA challenge required for broker ${normalizedBrokerId}`, {
          accountLogin: normalizedAccountId,
        });
        setModalState({
          visible: true,
          type: 'error',
          title: t('Two-Factor Authentication'),
          message: challengeMessage,
        });
        setTimeout(() => { if (AppState.currentState === 'active') otpInputRef.current?.focus(); }, 0);
        return;
      }

      // ── Defensive response parsing ──
      // The V2 server's spec (AuthTokenResponse) returns `token` + nested
      // `user`, while older deployments returned the flat `access_token` +
      // `account_login` shape. Accept BOTH so a server-side field rename
      // can't silently break login and leave trades with an undefined JWT.
      const accessToken = response.access_token ?? response.token;
      const refreshToken = response.refresh_token ?? response.refreshToken;

      // Fail closed if the server returned 200 OK without an access token.
      if (!accessToken) {
        throw new Error(t('Login server did not return an access token.'));
      }

      // Contract v3: account_login null means no trading account; stop here.
      const accountLogin = readLoginAccountLogin(response, normalizedAccountId);

      // Contract v3 sends no name/server/account type. These are placeholders
      // until enrichSignedInAccountProfile reads /account/{login} and
      // /broker/config after the session is committed.
      const accountName =
        response.account_name ??
        response.accountName ??
        response.name ??
        response.user?.account_name ??
        response.user?.accountName ??
        response.user?.name ??
        response.username ??
        response.user?.username ??
        'Trader';

      // expires_at is epoch seconds; expires_in is the fallback.
      const expiresAtIso = resolveLoginExpiresAtIso(response);

      // The response broker_id must match the selection ignoring case. The
      // exact directory value is kept for later requests and saved rows.
      const responseBrokerId = response.broker_id || response.brokerId || selectedEndpoints.brokerId;
      if (!isSameBrokerId(responseBrokerId, selectedEndpoints.brokerId)) {
        throw new Error(t('Login response did not match the selected broker.'));
      }

      // Keep the exact case-sensitive directory brokerId as our canonical ID everywhere.
      const canonicalBrokerId = selectedEndpoints.brokerId;

      // Look up the human-friendly broker display name from our validated directory list.
      const directoryBrokerName = brokerOptions.find(
        (option) => option.key === normalizeBrokerKey(canonicalBrokerId),
      )?.brokerName;

      // Resolve an immediate server label to show until background /broker/config enrichment completes.
      const immediateServerName = resolveLoginServerName({
        brokerConfigServerName: response.server ?? response.broker_server ?? response.brokerServer,
        directoryBrokerName,
        brokerId: canonicalBrokerId,
      });

      // Convert the account login ID to a string key for storage and session state.
      const savedLogin = String(accountLogin);

      // Inspect login response fields to see whether the account is demo, real, or not yet known.
      const accountEnvironmentEvidence = resolveAccountEnvironment(response, true);
      const resolvedAccountType = accountEnvironmentEvidence.accountType;

      // Build the unique key ("brokerId:login") used to check if this account was previously saved on this device.
      const accountEnvironmentKey = buildAccountEnvironmentKey(
        selectedEndpoints.brokerId,
        savedLogin,
      );

      // Check if we already know the demo/real environment from a prior saved-account entry.
      const matchingSavedAccount = useSavedAccounts.getState().accounts.find(
        (account) =>
          buildAccountEnvironmentKey(account.brokerId, account.login) === accountEnvironmentKey,
      );

      const previousAccountEnvironment: AccountEnvironmentState | null =
        matchingSavedAccount && matchingSavedAccount.accountType !== 'unknown'
          ? {
            accountKey: accountEnvironmentKey,
            accountType: matchingSavedAccount.accountType,
            accountEnvironmentSource: matchingSavedAccount.accountEnvironmentSource,
            isDemoAccount: matchingSavedAccount.accountType === 'demo',
          }
          : null;

      // Merge prior saved evidence with fresh login-response evidence to pick the best initial demo/real badge state.
      const initialAccountEnvironment = mergeAccountEnvironment(previousAccountEnvironment, {
        accountKey: accountEnvironmentKey,
        resolved: resolvedAccountType,
        source: accountEnvironmentEvidence.source,
        allowInitialFallback: true,
      })!;

      const accountType = initialAccountEnvironment.accountType;
      const accountEnvironmentSource = initialAccountEnvironment.accountEnvironmentSource;

      // Read the raw MT5 group string (if returned in the login payload) to persist on the saved account row.
      const responseAccountGroup = readRawAccountGroup(response);
      const isInvestorLogin = isInvestorReadOnlySession(response);

      if (isInvestorLogin) {
        const decision = await investorLoginConfirm.confirm(
          {
            accountLogin: savedLogin,
            brokerName: directoryBrokerName || immediateServerName || canonicalBrokerId,
          },
          loginAbortController.signal,
        );
        if (
          loginAbortController.signal.aborted ||
          !loginMountedRef.current ||
          activeLoginAttemptRef.current?.authorization !== commitAuthorization
        ) {
          return;
        }
        if (decision !== 'confirm') {
          cancelBrokerSessionCommitAuthorization(commitAuthorization);
          setPassword('');
          passwordValueRef.current = '';
          setTimeout(() => {
            if (AppState.currentState === 'active') {
              passwordInputRef.current?.focus();
            }
          }, 0);
          return;
        }
      }

      // Atomically persist tokens in SecureStore and switch the app's active runtime session to this account.
      const committedSession = await commitBrokerSession({
        session: {
          brokerId: selectedEndpoints.brokerId,
          accountLogin: savedLogin,
          apiBase: selectedEndpoints.apiBase,
          feedWsBase: selectedEndpoints.feedWsBase,
          tradeWsBase: selectedEndpoints.tradeWsBase,
          feedStatusUrl: selectedEndpoints.feedStatusUrl,
          servicesDomain: selectedEndpoints.servicesDomain,
          configVersion: selectedEndpoints.configVersion,

          // login_type "investor": read-only session, trade actions are hidden.
          investor: isInvestorLogin,
        },
        credentials: {
          accessToken,
          refreshToken: refreshToken ?? '',
          expiresAt: expiresAtIso,
        },
        account: {
          name: accountName,
          serverName: immediateServerName,
          logoUrl: selectedLogoUrl,
          accountType,
          accountEnvironmentSource,
        },
      }, commitAuthorization);

      // Capture provenance for the newly committed session so background tasks only apply if this session stays current.
      const committedProvenance = getActiveBrokerSessionProvenance(committedSession.session);

      // Record a green success entry in the Terminal Journal.
      recordAccountJournalEvent(`login succeeded on ${canonicalBrokerId}`, {
        level: 'success',
        accountLogin: savedLogin,
      });

      // Check if the user arrived at Login because they tapped Trade / New Order while logged out.
      const pendingTradeIntent = consumePendingTradeAuthIntent();
      if (
        pendingTradeIntent?.symbol &&
        (
          pendingTradeIntent.kind === 'order-ticket' ||
          pendingTradeIntent.kind === 'market-order' ||
          pendingTradeIntent.kind === 'pending-order'
        )
      ) {
        // Resume directly into the Order Ticket with the symbol, side, and origin the user originally requested.
        router.replace({
          pathname: '/trade/order-ticket',
          params: {
            symbol: pendingTradeIntent.symbol,
            ...(pendingTradeIntent.side ? { side: pendingTradeIntent.side } : {}),
            ...(pendingTradeIntent.origin ? { origin: pendingTradeIntent.origin } : {}),
          },
        });
      } else if (pendingTradeIntent) {
        // For general Trade-tab intents without a specific order ticket symbol, go straight to the Trade tab.
        router.replace('/(tabs)/trade');
      } else {
        // Normal login destination: replace Login with the live Quotes watchlist tab.
        router.replace('/(tabs)/quotes');
      }

      // Mark navigation started so `finally` keeps the button in its loading state while the screen transitions away.
      didStartSuccessNavigation = true;
      resetOtpChallengeState();

      // Register saved-account & password persistence so an immediate OTA reload flushes it
      // before `Updates.reloadAsync()` even if the deferred post-navigation frame has not fired yet.
      const runPostLoginCredentialPersistence = registerPendingPostAuthCredentialWork(() => {
        // Record this account in the persistent directory and stash the master
        // password securely so the user can one-tap switch back to it later
        // from the Accounts screen.
        upsertSavedAccount({
          login: savedLogin,
          name: accountName,
          brokerId: canonicalBrokerId,
          server: immediateServerName,
          serverUrl: normalizedServerUrl,
          logoUrl: selectedLogoUrl,
          accountType,
          accountEnvironmentSource,
          ...(responseAccountGroup ? { rawGroup: responseAccountGroup } : {}),
          lastUsedAt: Date.now(),
          hasCredentials: savePassword,
        });

        // Persist or clear saved credentials in both per-account and remembered-login SecureStore
        // according to the "Save password" toggle.
        if (savePassword) {
          setSavedAccountPassword(canonicalBrokerId, savedLogin, currentPassword).catch((err) => {
            console.error('[Login] Failed to persist saved-account credential', redactAuthPayload(err));
          });
          void saveSavedLoginCredentials(
            {
              broker: canonicalBrokerId,
              server_url: normalizedServerUrl,
              logo_url: selectedLogoUrl,
              login: savedLogin,
              pass: currentPassword,
            },
            { getItem: getSecureItemAsync, setItem: setSecureItemAsync },
          ).catch((err) => {
            console.error('[Login] Failed to persist remembered login credential', redactAuthPayload(err));
          });
        } else {
          removeSavedAccountPassword(canonicalBrokerId, savedLogin).catch(() => undefined);
          void clearSavedLoginPassword(canonicalBrokerId, savedLogin, {
            getItem: (key) => getSecureItemAsync(key),
            setItem: setSecureItemAsync,
          }).catch(() => undefined);
        }
      });

      // Defer non-blocking post-login persistence and profile fetches until after the route transition frame paints.
      schedulePostLoginWork(() => {
        runPostLoginCredentialPersistence();

        // The saved row must exist before bootstrap can return classification
        // evidence; otherwise a fast response would update only canonical
        // session state and the following seed write could persist stale data.
        const bootstrapPromise = bootstrapApp({
          accountLogin: savedLogin,
          expectedProvenance: committedProvenance,
        });

        bootstrapPromise.catch((err) => {
          console.error('[Login] Post-login bootstrap failed', redactAuthPayload(err));
        });

        // Name from /account/{login} (reusing bootstrap's fetch) and server
        // from /broker/config. Never blocks or fails the login.
        void enrichSignedInAccountProfile({
          provenance: committedProvenance,
          brokerId: canonicalBrokerId,
          accountLogin: savedLogin,
          accountDetail: bootstrapPromise.then((result) => result?.accounts ?? undefined),
        }).catch(() => undefined);

        // Refresh session-scoped caches after navigation has started.
        void invalidateSessionQueryRoots(
          queryClient,
          committedSession.session.cacheNamespace,
          ['accountDetail', 'brokerConfig'],
        );

      });

    } catch (error: any) {
      // Silently ignore errors if the screen unmounted, the request was intentionally aborted, or a newer session won.
      if (
        !loginMountedRef.current ||
        isLoginRequestAbortedError(error) ||
        isStaleBrokerSessionCommitError(error)
      ) {
        return;
      }

      // Redact any sensitive tokens/credentials from the error message before logging or displaying it.
      const safeErrorMessage = redactSensitiveString(
        typeof error?.message === 'string' && error.message.trim()
          ? error.message
          : t('Invalid credentials'),
      );

      if (isLoginOtpChallengeError(error)) {
        setOtpRequired(true);
        setShowOtpField(true);
        setOtpErrorMessage(safeErrorMessage);
        recordAccountJournalEvent(`login 2FA challenge/verification failed: ${safeErrorMessage}`, {
          level: 'error',
          accountLogin: normalizedAccountId,
        });
        setModalState({
          visible: true,
          type: 'error',
          title: t('Two-Factor Authentication'),
          message: safeErrorMessage,
        });
        setTimeout(() => { if (AppState.currentState === 'active') otpInputRef.current?.focus(); }, 0);
        return;
      }

      // Record the login failure in the Terminal Journal and show the error modal to the user.
      recordAccountJournalEvent(`login failed: ${safeErrorMessage}`, {
        level: 'error',
        accountLogin: normalizedAccountId,
      });

      setModalState({ visible: true, type: 'error', title: t('Login Failed'), message: safeErrorMessage });
    } finally {
      // Release the in-flight lock and clean up the commit authorization ticket.
      loginRequestInFlightRef.current = false;
      cancelBrokerSessionCommitAuthorization(commitAuthorization);
      if (activeLoginAttemptRef.current?.authorization === commitAuthorization) {
        activeLoginAttemptRef.current = null;
      }

      // Reset the button spinner only if we stayed on the login screen (e.g. after a validation or login error).
      if (!didStartSuccessNavigation) {
        if (loginMountedRef.current) {
          setIsLoading(false);
        }
      }
    }
  };

  // Releases the short 120 ms double-tap press guard after LOGIN is pressed.
  const releaseLoginSubmitPressGuard = () => {
    if (loginSubmitPressGuardTimerRef.current) {
      clearTimeout(loginSubmitPressGuardTimerRef.current);
    }

    loginSubmitPressGuardTimerRef.current = setTimeout(() => {
      loginSubmitPressGuardRef.current = false;
      loginSubmitPressGuardTimerRef.current = null;
    }, LOGIN_SUBMIT_PRESS_GUARD_MS);
  };

  // Immediate touch-down handler for the primary LOGIN button.
  const handleLoginPress = () => {
    // Ignore rapid duplicate touches or presses while a login HTTP request is already in flight.
    if (loginRequestInFlightRef.current || loginSubmitPressGuardRef.current) {
      return;
    }

    // Engage the short press guard and run the login submission inside latency telemetry.
    loginSubmitPressGuardRef.current = true;
    runImmediateAction('login.submit.touch', () => {
      // Snapshot + kick auth first. Spinner is set inside handleLogin only after
      // validation passes and the POST has already been started.
      const snapshot = getLoginCredentialsSnapshot();
      void handleLogin(snapshot);
      scheduleLoginKeyboardDismiss();
      releaseLoginSubmitPressGuard();
    });
  };

  // Immediate touch-down handler for opening the "Select Broker" searchable bottom sheet.
  const handleBrokerPickerPress = () => {
    runImmediateAction('login.brokerPicker.open', () => {
      // Dismiss any open text keyboard and open the external broker-picker store immediately.
      Keyboard.dismiss();
      brokerPickerStore.open();
      if (brokerOptions.length === 0 && !isBrokerServersLoading && !isBrokerServersFetching) {
        // Start the retry after the sheet has painted; the query's fetching
        // state change re-renders the whole screen and must not land in the
        // opening frame.
        requestAnimationFrame(() => {
          void refetchBrokerServers();
        });
      }
    });
  };

  // Handler for the "Register an account" link below LOGIN: dismisses keyboard, preloads Register, and pushes "/register-entry".
  const handleRegisterAccountPress = () => {
    runImmediateAction('login.register.open', () => {
      Keyboard.dismiss();
      void preloadRegisterScreen().catch(() => undefined);
      router.push('/register-entry');
    });
  };

  // Render the complete Login Account form, searchable Broker Picker sheet, and Success/Error modal overlay.
  return (
    <>
      {/* Hide Expo Router's default top bar because we render our own custom headerRow below. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* On Web, override browser yellow/blue autofill highlight boxes so inputs keep our exact theme colors. */}
      {Platform.OS === 'web' && (
        // @ts-ignore - Web only CSS injection
        <style>{`
          input:-webkit-autofill,
          input:-webkit-autofill:hover, 
          input:-webkit-autofill:focus, 
          input:-webkit-autofill:active {
              -webkit-box-shadow: 0 0 0 1000px ${T.bg} inset !important;
              -webkit-text-fill-color: ${T.text} !important;
              transition: background-color 5000s ease-in-out 0s;
          }
        `}</style>
      )}

      {/* Shift/resize the screen layout smoothly when the software keyboard opens on iOS (Android root padding is owned by AndroidKeyboardInsetHost). */}
      <KeyboardAvoidingView
        style={styles.bg}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
      >


        {/* ── Header ── */}
        {/* Top bar containing the circular Back button on the left and the "Login Account" title. */}
        <View style={styles.headerRow}>
          {/* Low-latency Back button that pops to the previous route or falls back to "/". */}
          <Pressable
            hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
            onPress={() => safeRouterBack(router, '/')}
            activateOnPressIn
            style={styles.backBtn}
          >
            {/* Left-pointing Back arrow icon colored to match the active theme text. */}
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* Localized screen header title ("Login Account"). */}
          <Text style={styles.headerTitle}>{t(screenCopy.headerTitle)}</Text>
        </View>

        {/* Scrollable body that tracks scroll offset and keeps whichever input is focused visible above the keyboard. */}
        <ScrollView
          ref={loginScrollRef}
          style={styles.container}
          contentContainerStyle={styles.scrollContent}
          onLayout={keepFocusedFieldVisible}
          onContentSizeChange={keepFocusedFieldVisible}
          onScroll={(event) => { loginScrollOffsetRef.current = event.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
        >

          {/* ── Section Title ── */}
          {/* Hero heading and subtitle introducing the sign-in form. */}
          <View style={styles.sectionTitleContainer}>
            {/* Main bold heading ("Sign in to your trading account"), auto-shrinking slightly on narrow screens. */}
            <Text
              style={styles.sectionTitle}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
            >
              {t(screenCopy.sectionTitle)}
            </Text>

            {/* Supporting subtitle underneath the main heading. */}
            <Text style={styles.sectionSubtitle}>{t('Secure access to your broker workspace')}</Text>
          </View>

          {/* ── Form Body ── */}
          {/* Centered responsive container holding all inputs, checkboxes, and action buttons. */}
          <View style={styles.formContainer}>

            {/* Broker Server Field */}
            {/* Wrapper View measured by `keepFocusedFieldVisible` (`collapsable={false}` keeps native measurement working on Android). */}
            <View ref={brokerFieldRef} collapsable={false} style={styles.fieldBlock}>
              {/* Field label above the Broker Server input box. */}
              <Text style={styles.inputLabel}>{t('Broker Server')}</Text>

              {/* Horizontal card row containing the broker logo/initials avatar, text input + status hints, and dropdown chevron. */}
              <View style={[styles.inputRow, styles.brokerInputRow]}>
                {/* Square rounded avatar showing either the broker's logo image or 2-letter uppercase initials. */}
                <View
                  style={[
                    styles.brokerAvatar,
                    (!selectedBrokerLogoUri || selectedBrokerLogoFailed) && styles.brokerAvatarFallback,
                  ]}
                >
                  {/* Show the remote broker logo image when a valid URL exists and hasn't failed loading. */}
                  {selectedBrokerLogoUri && !selectedBrokerLogoFailed ? (
                    <Image
                      key={selectedBrokerLogoUri}
                      source={{ uri: selectedBrokerLogoUri }}
                      style={styles.brokerAvatarImage}
                      resizeMode="contain"
                      resizeMethod={Platform.OS === 'android' ? 'resize' : undefined}
                      onError={() => setBrokerLogoFailed((prev) => ({
                        ...prev,
                        [selectedBrokerLogoUri]: true,
                      }))}
                    />
                  ) : (
                    /* Fallback: render 2-letter broker initials (such as "MQ") inside a colored badge. */
                    <Text style={styles.brokerAvatarInitials}>{selectedBrokerInitials}</Text>
                  )}
                </View>

                {/* Middle column stacking the editable Broker ID TextInput above inline broker/health status hints. */}
                <View style={styles.fieldValueColumn}>
                  {/* Editable input where the user can type a Broker ID directly (or view the ID picked from the sheet). */}
                  <TextInput
                    style={[styles.input, styles.brokerInput, { backgroundColor: 'transparent', outlineStyle: 'none', outlineWidth: 0, borderWidth: 0 }] as any}
                    value={brokerId}
                    onFocus={() => focusLoginField(brokerFieldRef.current)}
                    onChangeText={updateBrokerId}
                    onEndEditing={updateBrokerIdFromEndEditing}
                    autoCapitalize="none"
                    selectionColor={T.accent}
                    cursorColor={T.accent}
                    underlineColorAndroid="transparent"
                    importantForAutofill={"no" as any}
                    autoComplete="off"
                    textContentType="none"
                    spellCheck={false}
                    autoCorrect={false}
                    disableFullscreenUI={true}
                  />

                  {/* Inline hint row: shows selection error in red, matched "Broker Name / Region", or directory fetch error. */}
                  {brokerSelectionError ? (
                    <Text style={[styles.brokerInlineHint, styles.brokerInlineHintError]} numberOfLines={2}>
                      {brokerSelectionError}
                    </Text>
                  ) : selectedBrokerOption ? (
                    <Text style={styles.brokerInlineHint} numberOfLines={1}>
                      {formatSelectedBrokerHint(selectedBrokerOption)}
                    </Text>
                  ) : isBrokerServersError ? (
                    <Text style={[styles.brokerInlineHint, styles.brokerInlineHintError]} numberOfLines={2}>
                      {brokerDirectoryFailureMessage}
                    </Text>
                  ) : null}

                  {/* Dedicated slot displaying live "/health" check progress ("Checking broker server...") or unavailability warning.
                        Next to this column, LoginBrokerPickerExpandedState wraps the right-side button that opens the Broker Picker sheet. */}
                  <View style={styles.brokerHealthStatusSlot}>
                    {isBrokerHealthChecking ? (
                      <Text style={styles.brokerInlineHint} numberOfLines={1}>
                        {t('Checking broker server...')}
                      </Text>
                    ) : brokerHealthWarning ? (
                      <Text style={[styles.brokerInlineHint, styles.brokerInlineHintError]} numberOfLines={2}>
                        {brokerHealthWarning}
                      </Text>
                    ) : null}
                  </View>
                </View>
                <LoginBrokerPickerExpandedState store={brokerPickerStore}>
                  {(brokerPickerExpanded) => (
                    <Pressable
                      style={({ pressed }) => [
                        styles.brokerPickerBtn,
                        pressed && styles.brokerPickerBtnPressed,
                      ]}
                      onPress={handleBrokerPickerPress}
                      activateOnPressIn={Platform.OS !== 'ios'}
                      activateOnTouchStart={Platform.OS !== 'ios'}
                      hitSlop={LOGIN_TOUCH_HIT_SLOP}
                      latencyLabel="login.brokerPicker.open"
                      accessibilityRole="button"
                      accessibilityLabel={t('Select broker')}
                      accessibilityState={{
                        expanded: brokerPickerExpanded,
                        busy: isBrokerServersLoading || isBrokerServersFetching,
                      }}
                      testID="login-broker-picker-button"
                    >
                      {/* Show a small spinner while the broker directory is fetching; otherwise show a downward chevron. */}
                      {isBrokerServersLoading || isBrokerServersFetching ? (
                        <ActivityIndicator size="small" color={T.accent} />
                      ) : (
                        <Ionicons name="chevron-down" size={19} color={T.accent} />
                      )}
                    </Pressable>
                  )}
                </LoginBrokerPickerExpandedState>
              </View>
            </View>

            {/* Spacer/divider element between the Broker Server block and Login ID block. */}
            <View style={styles.fieldDivider} />

            {/* Login ID Field */}
            {/* Measurable wrapper View for the numeric trading account Login ID field. */}
            <View ref={loginIdFieldRef} collapsable={false} style={styles.fieldBlock}>
              {/* Field label ("Login ID"). */}
              <Text style={styles.inputLabel}>{t('Login ID')}</Text>

              {/* Styled input card row containing a leading person icon and the numeric TextInput. */}
              <View style={styles.inputRow}>
                {/* Leading person outline icon on the left side of the Login ID box. */}
                <Ionicons name="person-outline" size={21} color={T.textSub} style={styles.inputLeadingIcon} />

                {/* Numeric TextInput for entering the trader's account login number. */}
                <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                  {autofillReset.showFieldFallbackCaret('accountId') ? (
                    <View pointerEvents="none" style={{ position: 'absolute', left: 1, width: 2, height: 22, borderRadius: 1, backgroundColor: T.accent }} />
                  ) : null}
                  <TextInput
                    key={autofillReset.getFieldKey('accountId')}
                    ref={accountIdInputRef}
                    style={[styles.input, styles.stackedInput, { backgroundColor: 'transparent', outlineStyle: 'none', outlineWidth: 0, borderWidth: 0 }, autofillReset.getFieldShieldStyle('accountId')] as any}
                    value={accountId}
                    onFocus={() => {
                      autofillReset.handleFieldFocus('accountId');
                      focusLoginField(loginIdFieldRef.current);
                    }}
                    onBlur={() => autofillReset.handleFieldBlur('accountId')}
                    onChangeText={updateAccountId}
                    onEndEditing={updateAccountIdFromEndEditing}
                    autoCapitalize="none"
                    keyboardType="numeric"
                    selectionColor={T.accent}
                    cursorColor={T.accent}
                    underlineColorAndroid="transparent"
                    importantForAutofill={"no" as any}
                    autoComplete="off"
                    textContentType="none"
                    spellCheck={false}
                    autoCorrect={false}
                    disableFullscreenUI={true}
                  />
                </View>
              </View>
            </View>

            {/* Spacer/divider element between the Login ID block and Password block. */}
            <View style={styles.fieldDivider} />

            {/* Password Field */}
            {/* Measurable wrapper View for the account Password field. */}
            <View ref={passwordFieldRef} collapsable={false} style={styles.fieldBlock}>
              {/* Field label ("Password"). */}
              <Text style={styles.inputLabel}>{t('Password')}</Text>

              {/* Styled input card row containing a lock icon, masked password input, and show/hide eye button. */}
              <View style={styles.inputRow}>
                {/* Leading lock icon on the left side of the Password box. */}
                <Ionicons name="lock-closed-outline" size={21} color={T.textSub} style={styles.inputLeadingIcon} />

                {/* Password TextInput masked whenever `showPassword` is false. */}
                <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                  {autofillReset.showFieldFallbackCaret('password') ? (
                    <View pointerEvents="none" style={{ position: 'absolute', left: 1, width: 2, height: 22, borderRadius: 1, backgroundColor: T.accent }} />
                  ) : null}
                  <TextInput
                    key={autofillReset.getFieldKey('password')}
                    ref={passwordInputRef}
                    style={[styles.input, styles.stackedInput, { backgroundColor: 'transparent', outlineStyle: 'none', outlineWidth: 0, borderWidth: 0 }, autofillReset.getFieldShieldStyle('password')] as any}
                    value={password}
                    onFocus={() => {
                      autofillReset.handleFieldFocus('password');
                      focusLoginField(passwordFieldRef.current);
                    }}
                    onBlur={() => autofillReset.handleFieldBlur('password')}
                    onChangeText={updatePassword}
                    onEndEditing={updatePasswordFromEndEditing}
                    autoCapitalize="none"
                    secureTextEntry={!showPassword}
                    selectionColor={T.accent}
                    cursorColor={T.accent}
                    underlineColorAndroid="transparent"
                    importantForAutofill={"no" as any}
                    autoComplete="off"
                    textContentType="none"
                    spellCheck={false}
                    autoCorrect={false}
                    disableFullscreenUI={true}
                  />
                </View>

                {/* Eye button on the right that toggles whether the typed password characters are visible. */}
                <Pressable onPress={() => setShowPassword(!showPassword)} hitSlop={15} style={styles.eyeIconBtn}>
                  <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={21} color={T.textSub} />
                </Pressable>
              </View>
            </View>

            {/* Spacer/divider element below the Password block. */}
            <View style={styles.fieldDivider} />

            {/* Optional / Challenge-Triggered 2FA Authenticator Code */}
            {showOtpField || otpRequired ? (
              <View ref={otpFieldRef} collapsable={false} style={styles.fieldBlock}>
                <View style={styles.otpLabelRow}>
                  <Text style={[styles.inputLabel, { marginBottom: 0 }]}>{t('Authenticator Code (2FA)')}</Text>
                  {otpRequired ? (
                    <Text style={styles.otpRequiredBadge}>{t('Required')}</Text>
                  ) : null}
                </View>

                <View style={[styles.inputRow, otpErrorMessage ? styles.otpInputRowError : null]}>
                  <Ionicons name="shield-checkmark-outline" size={21} color={T.textSub} style={styles.inputLeadingIcon} />
                  <TextInput
                    ref={otpInputRef}
                    style={[styles.input, styles.stackedInput, { backgroundColor: 'transparent', outlineStyle: 'none', outlineWidth: 0, borderWidth: 0 } as any]}
                    value={otpCode}
                    onFocus={() => focusLoginField(otpFieldRef.current)}
                    onChangeText={updateOtpCode}
                    placeholder={t('6-digit or recovery code')}
                    placeholderTextColor={T.textSub}
                    autoCapitalize="characters"
                    keyboardType="default"
                    maxLength={16}
                    selectionColor={T.accent}
                    cursorColor={T.accent}
                    underlineColorAndroid="transparent"
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    spellCheck={false}
                    autoCorrect={false}
                    editable={!isLoading}
                    accessibilityLabel={t('Authenticator Code (2FA)')}
                    testID="login-otp-input"
                  />
                  {!otpRequired ? (
                    <Pressable
                      onPress={() => {
                        otpCodeValueRef.current = null;
                        setOtpCode('');
                        setShowOtpField(false);
                        setOtpErrorMessage('');
                      }}
                      hitSlop={LOGIN_TOUCH_HIT_SLOP}
                      style={styles.eyeIconBtn}
                      accessibilityRole="button"
                      accessibilityLabel={t('Hide 2FA code field')}
                    >
                      <Ionicons name="close-outline" size={21} color={T.textSub} />
                    </Pressable>
                  ) : null}
                </View>

                {otpErrorMessage ? (
                  <Text style={styles.otpErrorText} testID="login-otp-error">
                    {otpErrorMessage}
                  </Text>
                ) : null}
              </View>
            ) : (
              <View style={styles.otpToggleRow}>
                <Pressable
                  onPress={() => {
                    setShowOtpField(true);
                    setTimeout(() => { if (AppState.currentState === 'active') otpInputRef.current?.focus(); }, 0);
                  }}
                  hitSlop={LOGIN_TOUCH_HIT_SLOP}
                  disabled={isLoading}
                  accessibilityRole="button"
                  testID="login-toggle-otp-button"
                >
                  <Text style={styles.otpToggleText}>{t('Have a 2FA code?')}</Text>
                </Pressable>
              </View>
            )}

            {/* Save Password Checkbox */}
            {/* Touchable row toggling whether credentials should be remembered in SecureStore after login. */}
            <Pressable
              style={styles.checkboxRow}
              onPress={() => setSavePassword(!savePassword)}
              hitSlop={LOGIN_TOUCH_HIT_SLOP}
              latencyLabel="login.savePassword.toggle"
            >
              {/* Filled blue checkbox icon when enabled, or empty square outline when unchecked. */}
              <Ionicons
                name={savePassword ? "checkbox" : "square-outline"}
                size={24}
                color={savePassword ? T.trading.buy.primary : T.textSub}
              />

              {/* Label next to the checkbox ("Remember me"). */}
              <Text style={styles.checkboxText}>{t('Remember me')}</Text>
            </Pressable>

            {/* Primary solid LOGIN submit button: fires immediately on touch-down once broker health is verified. */}
            <Pressable
              style={({ pressed }) => [
                styles.loginBtn,
                (pressed || isLoginSubmitDisabled) && styles.loginBtnPressed
              ]}
              onPress={handleLoginPress}
              activateOnPressIn={Platform.OS !== 'ios'}
              activateOnTouchStart={Platform.OS !== 'ios'}
              disabled={isLoginSubmitDisabled}
              hitSlop={LOGIN_BUTTON_HIT_SLOP}
              pressRetentionOffset={LOGIN_BUTTON_PRESS_RETENTION_OFFSET}
              latencyLabel="login.submit"
              journalActionLabel="pressed Login button"
              journalActionSource="Actions"
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityState={{ disabled: isLoginSubmitDisabled, busy: isLoading }}
              testID="login-submit-button"
            >
              {/* Display a white spinner while authenticating; otherwise display "LOGIN". */}
              {isLoading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.loginBtnText}>{t('LOGIN')}</Text>
              )}
            </Pressable>

            {/* Show the "Don't have an account? Register an account" prompt only when allowed by the broker's sign-up gate. */}
            {signUpGate.any && (
              <View style={styles.registerPromptRow}>
                {/* Prompt question text ("Don't have an account?"). */}
                <Text style={styles.registerPromptText}>{t("Don't have an account?")}</Text>

                {/* Button that preloads and opens "/register-entry" to create a Demo account. */}
                <Pressable
                  style={({ pressed }) => [
                    styles.registerAccountBtn,
                    pressed && styles.registerAccountBtnPressed,
                  ]}
                  onPress={handleRegisterAccountPress}
                  hitSlop={LOGIN_BUTTON_HIT_SLOP}
                  pressRetentionOffset={LOGIN_BUTTON_PRESS_RETENTION_OFFSET}
                  latencyLabel="login.register.open"
                  journalActionLabel="opened account registration"
                  journalActionSource="Actions"
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={t('Register account')}
                  testID="login-register-account-button"
                >
                  {/* Highlighted link-style button label ("Register an account"). */}
                  <Text style={styles.registerAccountText}>{t('Register an account')}</Text>
                </Pressable>
              </View>
            )}
          </View>

        </ScrollView>

        {/* Searchable bottom-sheet modal listing all verified brokers from the broker directory. */}
        <LoginBrokerPickerSheet
          store={brokerPickerStore}
          title="Select Broker"
          actions={brokerPickerActions}
          searchable={brokerOptions.length > 0}
          searchPlaceholder="Search brokers..."
          detent="large"
          instantOpen

          // Keep the large searchable sheet at its final geometry on open and
          // remove every outgoing pixel before broker/health state can reflow
          // the login form. Replaying the compact close translation here looks
          // like the picker shrinks whenever a broker is selected.
          entryMotion="instant"
          immediateHostHideOnClose
          runActionAfterClose={false}
        />

        {/* Success/Error Modal Overlay */}
        {/* Full-screen dimmed backdrop and centered dialog card shown when validation or login fails (or succeeds). */}
        {modalState.visible && (
          <View style={[styles.modalOverlay, { justifyContent: 'center', alignItems: 'center', padding: 24 }]}>
            {/* Invisible backdrop button so tapping anywhere outside the dialog dismisses the modal. */}
            <Pressable style={StyleSheet.absoluteFillObject} onPress={handleModalClose} />

            {/* Scrollable modal card (handles long error messages cleanly on small screens). */}
            <ScrollView keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'} style={[styles.successModal, { maxHeight: Math.max(0, height - insets.top - insets.bottom - 48) }]} contentContainerStyle={styles.successModalContent}>
              {/* Circular icon badge: green checkmark for success, red 'X' for error. */}
              <View style={[styles.successIconBox, modalState.type === 'error' && { backgroundColor: T.trading.sell.primary }]}>
                <Ionicons name={modalState.type === 'success' ? 'checkmark' : 'close'} size={32} color="#fff" />
              </View>

              {/* Modal heading (e.g. "Login Failed" or "Error"). */}
              <Text style={styles.successTitle}>{modalState.title}</Text>

              {/* Detailed explanation or redacted server error message. */}
              <Text style={styles.successDesc}>{modalState.message}</Text>
            </ScrollView>
          </View>
        )}

        <InvestorReadOnlyLoginModal
          visible={investorLoginConfirm.isOpen}
          accountLogin={investorLoginConfirm.prompt?.accountLogin ?? ''}
          brokerName={investorLoginConfirm.prompt?.brokerName ?? ''}
          onUseMasterPassword={investorLoginConfirm.handleUseMasterPassword}
          onConfirmReadOnly={investorLoginConfirm.handleConfirmReadOnly}
          onDismiss={investorLoginConfirm.handleDismiss}
        />
      </KeyboardAvoidingView>
    </>
  );
}

// Builds theme-aware, safe-area-aware, responsive styles for AccountLoginScreen.
function makeStyles(T: ThemeColors, isDark: boolean, insets: EdgeInsets, width: number, fontScale: number) {
  // Primary page surface color from the active theme.
  const pageBg = T.bg;

  // Input card background: subtle glass surface in dark mode, crisp white card in light mode.
  const fieldBg = isDark ? T.glass1 : '#FFFFFF';

  // Input card border color: theme border in dark mode, soft cool-gray border in light mode.
  const fieldBorder = isDark ? T.border : '#DFE7F1';

  // Drop-shadow base color for light-mode elevation.
  const shadowColor = isDark ? '#000000' : T.textDark;

  // Accent link color used for "Register an account" text in dark vs. light mode.
  const secondaryText = isDark ? '#93C5FD' : T.trading.buy.primary;

  // Horizontal side padding: tighter 20px on very narrow phones (<360px), roomier 34px on wider screens.
  const pageGutter = width - insets.left - insets.right < 360 ? 20 : 34;

  // Create and return the compiled React Native StyleSheet object.
  return StyleSheet.create({
    // Full-screen root KeyboardAvoidingView padded safely clear of the top notch and side cutouts.
    bg: {
      flex: 1,
      backgroundColor: T.bg,
      paddingTop: insets.top + 8,
      paddingLeft: insets.left,
      paddingRight: insets.right,
    },

    // Main ScrollView filling the remaining vertical space below the header.
    container: {
      flex: 1,
      backgroundColor: pageBg,
    },

    /* Header */
    // Horizontal top bar holding the circular Back button and "Login Account" title.
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
    },

    // Circular 40x40 glass button behind the left Back arrow icon.
    backBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 8,
      backgroundColor: T.glass1,
    },

    // Medium-bold 20px title text inside the top bar.
    headerTitle: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    // Inner padding of the ScrollView ensuring breathing room above the bottom home indicator.
    scrollContent: {
      paddingTop: 20,
      paddingBottom: Math.max(36, insets.bottom + 16),
    },

    /* Section Title */
    // Centered responsive wrapper (capped at 760px on tablets/web) for the hero title and subtitle.
    sectionTitleContainer: {
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingHorizontal: pageGutter,
      paddingTop: 0,
      paddingBottom: 30,
    },

    // Bold 22px hero title ("Sign in to your trading account").
    sectionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      lineHeight: 28,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textAlign: 'left',
      letterSpacing: 0,
    },

    // Muted 15px subtitle below the main heading.
    sectionSubtitle: {
      color: T.textSub,
      fontSize: FONT_SIZE.lg,
      lineHeight: 21,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 12,
    },


    // Centered responsive wrapper (capped at 760px) containing all input fields and buttons.
    formContainer: {
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingHorizontal: pageGutter,
      marginTop: 0,
    },

    /* Input Rows */
    // Vertical spacing below each labeled field block.
    fieldBlock: {
      marginBottom: 14,
    },

    // Rounded bordered card holding an input's leading icon, TextInput, and trailing button.
    inputRow: {
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 58,
      paddingVertical: 0,
      paddingLeft: 14,
      paddingRight: 12,
      marginBottom: 0,
      borderWidth: 1,
      borderColor: fieldBorder,
      borderRadius: 8,
      backgroundColor: fieldBg,
      shadowColor,
      shadowOpacity: isDark ? 0 : 0.035,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: isDark ? 0 : 1,
    },

    // Taller input card variant for Broker Server so the inline broker hint and health status fit comfortably.
    brokerInputRow: {
      minHeight: Math.max(80, Math.ceil(80 * fontScale)),
      paddingVertical: 12,
      alignItems: 'center',
    },

    // Semi-bold 14px label placed above each input card.
    inputLabel: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 8,
      backgroundColor: 'transparent',
    },

    // Base borderless TextInput style stretching horizontally inside `inputRow`.
    input: {
      flex: 1,
      minWidth: 0,
      color: T.text,
      fontSize: FONT_SIZE.xl,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.regular,
      padding: 0,
      paddingHorizontal: 0,
      margin: 0,
      textAlignVertical: 'center',
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
      borderRadius: 0,
      shadowOpacity: 0,
      elevation: 0,
    },

    // Vertical flex column inside Broker Server holding the TextInput + inline subtitle + health slot.
    fieldValueColumn: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },

    // Font-scale-aware height for single-line Login ID and Password TextInputs.
    stackedInput: {
      height: Math.max(40, Math.ceil(22 * fontScale + 16)),
      minHeight: 40,
      marginTop: 0,
    },

    // Compact single-line height for the Broker ID TextInput stacked above its hint text.
    brokerInput: {
      flex: 0,
      height: Math.max(25, Math.ceil(22 * fontScale + 3)),
      minHeight: 25,
      marginTop: 0,
    },

    // Circular 36x36 button on the right side of the Broker Server card for opening the broker picker sheet.
    brokerPickerBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 8,
      borderWidth: 0,
      backgroundColor: 'transparent',
    },

    // Subtle opacity dim when the broker picker chevron button is pressed.
    brokerPickerBtnPressed: {
      opacity: 0.78,
    },

    // Small 12px secondary text line under the Broker ID showing matched broker/region or health check status.
    brokerInlineHint: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 16,
      marginTop: 1,
    },

    // Red error color override applied to `brokerInlineHint` when broker selection or health fails.
    brokerInlineHintError: {
      color: T.trading.sell.primary,
    },

    // Container for the broker health check status text (collapses to 0 height when idle/healthy).
    brokerHealthStatusSlot: {
      // An empty status must not shift the broker name away from the logo's
      // center. The row can grow when a checking/error message is present.
      minHeight: 0,
    },

    /* Divider between fields */
    // Zero-height invisible structural divider between field blocks.
    fieldDivider: {
      height: 0,
      backgroundColor: 'transparent',
      marginLeft: 0,
    },

    /* Eye Icon */
    // Circular 36x36 touch target for the show/hide password eye icon.
    eyeIconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 8,
      backgroundColor: 'transparent',
    },

    // Fixed-width centered slot for leading icons (person/lock) so text aligns cleanly across rows.
    inputLeadingIcon: {
      width: 32,
      textAlign: 'center',
      marginRight: 10,
    },

    // 32x32 rounded square container holding the selected broker's logo image on the left of the Broker Server row.
    brokerAvatar: {
      width: 32,
      height: 32,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 10,
      overflow: 'hidden',
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)',
    },

    // Solid blue background used when `brokerAvatar` falls back to 2-letter text initials.
    brokerAvatarFallback: {
      backgroundColor: T.trading.buy.primary,
      borderWidth: 0,
    },

    // Inner 24x24 dimensions for the broker logo `<Image>`.
    brokerAvatarImage: {
      width: 24,
      height: 24,
    },

    // Bold white 11px uppercase initials text inside `brokerAvatarFallback`.
    brokerAvatarInitials: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    /* Checkbox */
    // Horizontal touchable row for the "Remember me" checkbox and label.
    checkboxRow: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      marginTop: 2,
      marginBottom: 14,
      paddingVertical: 2,
    },

    // Secondary 14px text next to the "Remember me" checkbox icon.
    checkboxText: {
      flexShrink: 1,
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      marginLeft: 12,
    },

    /* Solid Login Button */
    // Full-width primary blue submit button with a soft glowing drop shadow.
    loginBtn: {
      backgroundColor: T.trading.buy.primary,
      minHeight: 56,
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 0,
      shadowColor: T.trading.buy.primary,
      shadowOpacity: 0.3,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 6,
    },

    // Dimmed opacity applied when the LOGIN button is actively pressed or disabled.
    loginBtnPressed: {
      opacity: 0.85,
    },

    // Crisp white 16px semi-bold label inside the LOGIN button.
    loginBtnText: {
      textAlign: 'center',
      flexShrink: 1,
      color: '#ffffff',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    // Centered wrapping row below LOGIN holding "Don't have an account? Register an account".
    registerPromptRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 16,
    },

    // Muted 13px text for "Don't have an account?".
    registerPromptText: {
      textAlign: 'center',
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Touchable inline button wrapper around "Register an account".
    registerAccountBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 32,
      paddingHorizontal: 6,
      marginLeft: 4,
      backgroundColor: 'transparent',
    },

    // Slight dim feedback when pressing "Register an account".
    registerAccountBtnPressed: {
      opacity: 0.82,
    },

    // Bold 13px blue accent text for "Register an account".
    registerAccountText: {
      textAlign: 'center',
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    otpLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },

    otpRequiredBadge: {
      color: '#F59E0B',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
    },

    otpInputRowError: {
      borderColor: T.trading.sell.primary,
    },

    otpErrorText: {
      color: T.trading.sell.primary,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      marginTop: 6,
    },

    otpToggleRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      marginTop: -4,
      marginBottom: 8,
    },

    otpToggleText: {
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    /* Success / Error Modal */
    // Full-screen translucent dark backdrop rendered above the form when `modalState.visible` is true.
    modalOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0, 0, 0, 0.6)',
      justifyContent: 'center',
      zIndex: 999,
      elevation: 999,
    },

    // Centered rounded glass dialog box displaying login error or success messages.
    successModal: {
      width: '100%',
      maxWidth: 340,
      backgroundColor: T.glass2,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: T.borderMedium,
      shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.2, shadowRadius: 24, elevation: 12,
    },

    // Inner padding and horizontal centering for the modal's ScrollView content.
    successModalContent: {
      padding: 24,
      alignItems: 'center',
    },

    // 64x64 circular badge behind the modal's checkmark/close icon (defaults to green, overridden to red on error).
    successIconBox: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: '#34C759',
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 16,
    },

    // Bold 20px modal heading text.
    successTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      marginBottom: 8,
    },

    // Centered 14px secondary modal description text.
    successDesc: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      textAlign: 'center',
      marginBottom: 24,
      lineHeight: 20,
    },

    // Full-width accent action button style reserved for modal confirmation actions.
    successBtn: {
      backgroundColor: T.accent,
      width: '100%',
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: 'center',
    },

    // White 16px semi-bold label inside `successBtn`.
    successBtnText: {
      color: '#fff',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
  });
}

// Export the default "/login" route component, which opens the unified AuthEntryScreen in "login" mode.
export default function SharedAuthenticationEntry() { return <AuthEntryScreen form="login" />; }

