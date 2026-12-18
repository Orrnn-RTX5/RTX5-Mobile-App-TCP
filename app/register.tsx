// =============================================================================
// FILE: app/register.tsx
//
// What this file does (in simple words):
// This file implements the "/register" route and the Demo Account registration
// screen where new or guest users fill in their personal details (name, email,
// phone, master password, initial virtual balance, and demo account group) to
// instantly open and sign into a live-quoted Demo trading account.
//
// Key features built into this file:
// 1. Fast First Paint & Deferred Queries: Paints the registration form shell
//    immediately, notifies any launch preview cover (`notifyRegisterScreenReady`)
//    that the screen is ready, and defers network queries (demo service status,
//    demo groups, broker servers) slightly so opening feels instant.
// 2. Real-Time Password Strength & Validation: Checks email format, optional
//    international phone number digits + country dial code, positive virtual
//    balance, and explicit Terms & Privacy Policy checkbox acceptance.
// 3. End-to-End Demo Provisioning + Auto-Login: Calls the public demo creation
//    endpoint (`POST /api/v1/public/demo-account`), immediately signs into the
//    newly created MT5 login, commits the encrypted session atomically, saves
//    the account for one-tap switching, and resumes any pending trade intent.
// =============================================================================

// Import the unified AuthEntryScreen rendered by the default "/register" route export at the bottom of this file.
import { AuthEntryScreen } from '../src/features/auth/AuthEntryScreen';

// Import FastPressable (aliased as Pressable) for instant touch-down responsiveness on Back, pickers, and submit.
import { FastPressable as Pressable } from '../src/ui/components/FastPressable';

// Import Stack (to hide the default top bar), router (for navigation), and useLocalSearchParams (for URL query params).
import { Stack, router, useLocalSearchParams } from 'expo-router';

// Import useIsFocused so we can drop the heavy form tree when another screen covers this route.
import { useIsFocused } from '@react-navigation/native';

// Import React and `useState` for managing form inputs, pickers, and loading state.
import React, { useState } from 'react';

// Import React Native UI components, Alert dialogs, Keyboard/Linking utilities, layout event types, and window dimensions.
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  type GestureResponderEvent,
  Linking,
  type LayoutChangeEvent,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

// Import Ionicons vector icons used inside form fields, password eye toggle, and checkboxes.
import Ionicons from '@expo/vector-icons/Ionicons';

// Import Svg and Path to draw the crisp custom vector Back arrow in the top header.
import Svg, { Path } from 'react-native-svg';

// Import LinearGradient to render the blue gradient background on the "Register a demo account" button.
import { LinearGradient } from 'expo-linear-gradient';

// Import safe-area inset hook and type so headers and scroll padding clear notches and home bars.
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';

// Import hook returning the active theme mode ('dark' or 'light').
import { useThemeMode } from '../src/state/themeMode';

// Import saved-accounts store hook and SecureStore password helpers so newly created demo accounts are saved automatically.
import { useSavedAccounts, setSavedAccountPassword } from '../src/state/savedAccounts';
import { saveSavedLoginCredentials } from '../src/state/savedLoginCredentials';
import { getSecureItemAsync, setSecureItemAsync } from '../src/utils/secureStorage';

// Import login API function and abort-error checker used to sign into the newly created demo account.
import { isLoginRequestAbortedError, loginAPI } from '../src/api/auth';

// Import helper checking whether a login token belongs to a read-only investor session.
import { isInvestorReadOnlySession } from '../src/api/investorSession';

// Import helper fetching `/broker/config` metadata (such as `server_name`) for the demo broker.
import { getBrokerConfig } from '../src/api/broker';

// Import active theme color palette hook and its TypeScript type.
import { useTheme, type ThemeColors } from '../src/ui/theme/useTheme';

// Import hook that delays turning on non-urgent background queries until after the screen has painted smoothly.
import { useDeferredActiveFlag } from '../src/hooks/useDeferredActiveFlag';

// Import React Query client hook so cached account queries can be refreshed after registration succeeds.
import { useQueryClient } from '@tanstack/react-query';

// Import React Query hook fetching the broker directory list (used to resolve the demo broker's auth server route).
import { useBrokerServers } from '../src/query/broker';

// Import helper invalidating session-scoped React Query caches for the newly signed-in account.
import { invalidateSessionQueryRoots } from '../src/query/authenticatedQueryScope';

// Import `useTranslation` hook (`t`) for localizing all form labels, placeholders, and error alerts.
import { useTranslation } from '../src/i18n/useTranslation';

// Import helper that clears OS autofill highlight tints after saved-password/credential autofill.
import { useAutofillHighlightReset } from '../src/features/auth/autofillHighlightReset';

// Import helper consuming any pending trade intent (e.g. opening Order Ticket) that triggered authentication.
import { consumePendingTradeAuthIntent } from '../src/features/trade/tradeAuthGate';

// Import legal link helpers resolving verified HTTPS URLs for Privacy Policy and Terms & Conditions.
import { getConfiguredPrivacyPolicyUrl, getConfiguredTermsUrl, resolveLegalUrl } from '../src/config/legalLinks';

// Import Orrnn public demo constants, health checker, and auth-route resolver.
import {
  ORRNN_DEMO_BROKER_ID,
  ORRNN_DEMO_INITIAL_BALANCE,
  ORRNN_DEMO_ORIGIN_BROKER,
  isOrrnnDemoHealthy,
  resolveOrrnnDemoBrokerAuthRoute,
} from '../src/api/publicDemo';

// Import React Query hooks for checking demo service status, listing demo groups, and creating a demo account.
import {
  useCreateOrrnnDemoAccount,
  useOrrnnDemoGroups,
  useOrrnnDemoStatus,
} from '../src/query/publicDemo';

// Import handoff notifier that tells RegisterEntry / RegisterLaunchHost when this form has painted on screen.
import { notifyRegisterScreenReady } from '../src/features/settings/registerHandoffState';

// Import safe back-navigation helpers that keep Back taps responsive and crash-free.
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../src/utils/navigation';

// Import Broker Detail launch-cover helpers for smooth return transitions when opened from Broker Detail.
import {
  brokerDetailLaunchController,
  showBrokerDetailReturnLaunch,
} from '../src/features/settings/brokerDetailLaunchController';

// Import Register launch-cover controller helpers for coordinating Back presses during launch handoffs.
import {
  hideRegisterLaunch,
  registerLaunchController,
  requestRegisterLaunchBack,
} from '../src/features/settings/registerLaunchController';

// Import validation helpers checking email syntax and international phone number length/digits.
import { isValidEmail, isValidPhoneNumber } from '../src/utils/contactValidation';

// Import searchable bottom-sheet ActionSheet component used for picking Country Code and Demo Group.
import { ActionSheet } from '../src/ui/components/ActionSheet';

// Import Terminal Journal logger to record demo registration requests, blocks, successes, and failures.
import { recordAccountJournalEvent } from '../src/state/terminalJournalState';

// Import atomic session coordinator helpers so newly created demo sessions commit safely without races.
import {
  authorizeBrokerSessionCommit,
  cancelBrokerSessionCommitAuthorization,
  commitBrokerSession,
  isStaleBrokerSessionCommitError,
  type BrokerSessionCommitAuthorization,
} from '../src/services/brokerSessionCoordinator';

// Import redaction utilities so passwords and tokens are stripped before logging or showing errors.
import { redactAuthPayload, redactSensitiveString } from '../src/api/authRedaction';

// Import account-environment domain helpers to stamp newly registered demo accounts with `accountType: 'demo'`.
import {
  buildAccountEnvironmentKey,
  mergeAccountEnvironment,
  type AccountEnvironmentSource,
} from '../src/domain/accountType';
import { FONT_SIZE, FONT_WEIGHT } from '../src/ui/theme/typography';

// Union type listing every text field whose vertical Y position is tracked for keyboard auto-scrolling.
type RegisterFieldKey =
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'phone'
  | 'password'
  | 'initialBalance';

// Vertical breathing room (in pixels) kept above a focused input when scrolling it clear of the keyboard.
const REGISTER_FIELD_SCROLL_OFFSET_Y = Platform.OS === 'android' ? 232 : 176;

// Short delay before scrolling to a newly focused input so the native keyboard has started opening.
const REGISTER_FIELD_FOCUS_DELAY_MS = Platform.OS === 'android' ? 260 : 80;

// Extra bottom scroll padding so even the lowest fields can scroll comfortably above the open keyboard.
const REGISTER_KEYBOARD_BOTTOM_PADDING = Platform.OS === 'android' ? 220 : 120;

// Soft light-mode page background matching the Quotes screen and registration preview cover.
const REGISTER_QUOTES_LIGHT_BACKGROUND = '#F2F4F8';

// Fallback route used when pressing Back if there is no previous screen in the router stack.
const REGISTER_BACK_FALLBACK_HREF = '/(tabs)/settings';

// Brief 150 ms touch-guard window on focus so carry-over taps from the previous screen don't accidentally open a picker.
const REGISTER_INITIAL_PICKER_PRESS_GUARD_MS = 150;

// Delay (180 ms) after first paint before starting background demo status/group/broker network queries.
const REGISTER_ROUTE_DATA_DELAY_MS = 180;

// High-resolution monotonic clock helper (falls back to `Date.now()` if `performance.now` is absent).
const getRegisterInteractionNow = () => (
  typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now()
);

// Static list of supported country dial codes shown in the Phone Country Code picker sheet.
const DEMO_COUNTRY_OPTIONS = [
  { label: 'United States', code: 'US', dialCode: '+1' },
  { label: 'India', code: 'IN', dialCode: '+91' },
  { label: 'United Kingdom', code: 'GB', dialCode: '+44' },
  { label: 'United Arab Emirates', code: 'AE', dialCode: '+971' },
  { label: 'Canada', code: 'CA', dialCode: '+1' },
  { label: 'Australia', code: 'AU', dialCode: '+61' },
  { label: 'Germany', code: 'DE', dialCode: '+49' },
  { label: 'France', code: 'FR', dialCode: '+33' },
  { label: 'Italy', code: 'IT', dialCode: '+39' },
  { label: 'Spain', code: 'ES', dialCode: '+34' },
  { label: 'Netherlands', code: 'NL', dialCode: '+31' },
  { label: 'Switzerland', code: 'CH', dialCode: '+41' },
  { label: 'Singapore', code: 'SG', dialCode: '+65' },
  { label: 'Malaysia', code: 'MY', dialCode: '+60' },
  { label: 'Indonesia', code: 'ID', dialCode: '+62' },
  { label: 'Thailand', code: 'TH', dialCode: '+66' },
  { label: 'Vietnam', code: 'VN', dialCode: '+84' },
  { label: 'Philippines', code: 'PH', dialCode: '+63' },
  { label: 'Japan', code: 'JP', dialCode: '+81' },
  { label: 'South Korea', code: 'KR', dialCode: '+82' },
  { label: 'China', code: 'CN', dialCode: '+86' },
  { label: 'Hong Kong', code: 'HK', dialCode: '+852' },
  { label: 'South Africa', code: 'ZA', dialCode: '+27' },
  { label: 'Nigeria', code: 'NG', dialCode: '+234' },
  { label: 'Brazil', code: 'BR', dialCode: '+55' },
  { label: 'Mexico', code: 'MX', dialCode: '+52' },
  { label: 'Turkey', code: 'TR', dialCode: '+90' },
  { label: 'Saudi Arabia', code: 'SA', dialCode: '+966' },
] as const;

// Default selected phone country option (+1 United States).
const DEFAULT_DEMO_COUNTRY = DEMO_COUNTRY_OPTIONS[0];

// TypeScript union of all 2-letter ISO country codes in `DEMO_COUNTRY_OPTIONS`.
type DemoCountryCode = (typeof DEMO_COUNTRY_OPTIONS)[number]['code'];

// Keys identifying the two lazy-mounted searchable ActionSheets on this screen (Country Code and Group).
type RegisterPickerHostKey =
  | 'phoneCountry'
  | 'group';

// Prepends the selected country dial code (e.g. "+91") to the phone number unless empty or already starting with "+".
const formatDemoPhoneForSubmission = (dialCode: string, phoneNumber: string) => {
  const trimmedPhone = phoneNumber.trim();
  if (!trimmedPhone) {
    return undefined;
  }

  return trimmedPhone.startsWith('+') ? trimmedPhone : `${dialCode}${trimmedPhone}`;
};

/**
 * Screen for opening a new Demo or Real account. Contains forms for user details, server selection, and account preferences.
 */
// Full Demo Account registration form component.
function LegacyRegisterScreen() {
  // Store action to persist the newly registered demo account in the local saved-accounts list.
  const upsertSavedAccount = useSavedAccounts((s) => s.upsertAccount);

  // React Query client used to invalidate stale session queries after auto-login.
  const queryClient = useQueryClient();

  // Localization function `t` for translating labels, alerts, and button text.
  const { t } = useTranslation();

  // True when this screen is actively focused at the top of the navigation stack.
  const isScreenFocused = useIsFocused();

  // Read optional query parameters indicating where we navigated from (`origin`) and which launch cover opened us.
  const { origin, registerLaunchRevision } = useLocalSearchParams<{
    origin?: string;
    registerLaunchRevision?: string;
  }>();

  // True when opened from Broker Detail so pressing Back returns there smoothly.
  const returnsToBrokerDetail = origin === 'broker-detail';

  // Numeric launch revision ID parsed from the URL query string.
  const parsedRegisterLaunchRevision = Number(registerLaunchRevision);

  // Flips to true right after the first animation frame paints so heavy queries don't compete with initial mount.
  const [firstPaintReady, setFirstPaintReady] = useState(false);

  // Schedule `setFirstPaintReady(true)` on the first animation frame (or 16ms fallback timer).
  React.useEffect(() => {
    let cancelled = false;
    let frameId: number | null = null;
    const markReady = () => {
      if (!cancelled) {
        setFirstPaintReady(true);
      }
    };

    if (typeof globalThis.requestAnimationFrame === 'function') {
      frameId = globalThis.requestAnimationFrame(markReady);
    } else {
      const timerId = setTimeout(markReady, 16);

      return () => {
        cancelled = true;
        clearTimeout(timerId);
      };
    }

    return () => {
      cancelled = true;
      if (frameId !== null) {
        globalThis.cancelAnimationFrame?.(frameId);
      }
    };
  }, []);

  // Wait 180 ms after focus + first paint before enabling background demo status, demo groups, and broker queries.
  const registerDataActive = useDeferredActiveFlag(
    isScreenFocused && firstPaintReady,
    REGISTER_ROUTE_DATA_DELAY_MS,
  );

  // Query whether the public Orrnn Demo provisioning service is currently online and healthy.
  const {
    data: demoStatus,
    isLoading: isDemoStatusLoading,
    error: demoStatusError,
  } = useOrrnnDemoStatus(registerDataActive);

  // True once the demo status endpoint reports the demo account service is healthy.
  const isDemoServiceReady = isOrrnnDemoHealthy(demoStatus);

  // Fetch the allowed MT5 demo account groups (currency, leverage, group name) once the demo service is confirmed healthy.
  const {
    data: demoGroups,
    isLoading: isDemoGroupsLoading,
    error: demoGroupsError,
  } = useOrrnnDemoGroups(registerDataActive && isDemoServiceReady);

  // Fetch the broker directory list so we can resolve the exact login gateway URL for `orrnn-demo`.
  const {
    data: brokerServers = [],
    refetch: refetchBrokerServers,
  } = useBrokerServers(registerDataActive);

  // Mutation hook calling `POST /api/v1/public/demo-account` to create a new demo trading account.
  const createDemoAccount = useCreateOrrnnDemoAccount();

  // State storing the name of the user-selected MT5 demo group (defaults to first returned group when empty).
  const [selectedGroupName, setSelectedGroupName] = useState('');

  // Array of available demo groups returned by the backend (or empty array while loading).
  const demoGroupOptions = demoGroups?.groups ?? [];

  // Resolved group object matching `selectedGroupName`, falling back automatically to the first available group.
  const selectedDemoGroup =
    demoGroupOptions.find((group) => group.name === selectedGroupName) ??
    demoGroupOptions[0];

  // Cold-start network checks should never hide the form. They only control
  // whether the final submit is enabled once the live demo contract is ready.
  const isPreparingDemoAccount =
    !registerDataActive ||
    isDemoStatusLoading || (isDemoServiceReady && isDemoGroupsLoading);

  // Localized label shown inside the primary submit button.
  const registerButtonLabel = t('Register a demo account');

  // Form field state: trader's first name (required).
  const [firstName, setFirstName] = useState('');

  // Form field state: trader's last name (optional).
  const [lastName, setLastName] = useState('');

  // Form field state: trader's email address (required).
  const [email, setEmail] = useState('');

  // Form field state: trader's local phone digits (optional).
  const [phone, setPhone] = useState('');

  // Form field state: selected 2-letter country code for the phone dial prefix.
  const [phoneCountryCode, setPhoneCountryCode] = useState<DemoCountryCode>(DEFAULT_DEMO_COUNTRY.code);

  // Controls whether the Phone Country Code searchable ActionSheet is currently open.
  const [phoneCountryPickerOpen, setPhoneCountryPickerOpen] = useState(false);

  // Controls whether the Demo Group searchable ActionSheet is currently open.
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);

  // Form field state: chosen Master Password for the new demo trading account (required).
  const [password, setPassword] = useState('');

  // Form field state: starting virtual deposit balance (defaults to `ORRNN_DEMO_INITIAL_BALANCE`, e.g. 10000).
  const [initialBalance, setInitialBalance] = useState(String(ORRNN_DEMO_INITIAL_BALANCE));

  // Tracks which ActionSheet hosts have been opened at least once so closed pickers cost zero initial mount work.
  const [mountedPickerHosts, setMountedPickerHosts] = useState<Record<RegisterPickerHostKey, boolean>>({
    phoneCountry: false,
    group: false,
  });

  // Tracks whether the user has explicitly checked the Terms & Conditions and Privacy Policy consent box.
  const [termsAccepted, setTermsAccepted] = useState(false);

  // Controls whether the Master Password input shows plain text (true) or dots (false).
  const [showPassword, setShowPassword] = useState(false);

  // Controls whether the submit button displays an ActivityIndicator spinner during registration/auto-login.
  const [isLoading, setIsLoading] = useState(false);

  // Synchronous ref lock preventing duplicate registration submissions on rapid double-taps.
  const registerSubmitInFlightRef = React.useRef(false);

  // Tracks whether this component is still mounted so async callbacks never update state after unmount.
  const registerMountedRef = React.useRef(true);

  // Holds the active registration attempt's session-commit ticket and login AbortController for clean cancellation.
  const activeRegisterAttemptRef = React.useRef<{
    authorization: BrokerSessionCommitAuthorization;
    controller: AbortController;
  } | null>(null);

  // Refs for credential inputs so OS autofill highlight resets can blur and remount them cleanly.
  const emailInputRef = React.useRef<TextInput>(null);
  const passwordInputRef = React.useRef<TextInput>(null);
  const autofillReset = useAutofillHighlightReset<'email' | 'password'>({
    fields: ['email', 'password'],
    values: { email, password },
    disabled: isLoading || Platform.OS === 'web',
    enableEmptyShield: Platform.OS === 'android',
    blurField: (field) => {
      (field === 'password' ? passwordInputRef : emailInputRef).current?.blur();
    },
  });

  // Ref to the form's ScrollView so focused lower inputs can scroll above the software keyboard.
  const scrollViewRef = React.useRef<React.ElementRef<typeof ScrollView> | null>(null);

  // Map storing each input row's measured `y` coordinate inside the form container.
  const fieldYPositionsRef = React.useRef<Partial<Record<RegisterFieldKey, number>>>({});

  // Timer ref used to delay keyboard-avoidance scrolling slightly after an input receives focus.
  const fieldFocusTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Synchronous ref guard ensuring Back navigation only triggers once even if tapped repeatedly.
  const registerBackNavigationStartedRef = React.useRef(false);

  // Ensures `notifyRegisterScreenReady` is fired only once after the root View completes its first layout.
  const registerReadyNotifiedRef = React.useRef(false);

  // Timestamp until which picker buttons ignore stray touch-through presses right after the screen focuses.
  const registerPickerPressBlockedUntilRef = React.useRef(
    getRegisterInteractionNow() + REGISTER_INITIAL_PICKER_PRESS_GUARD_MS,
  );

  // Tracks the previous `isScreenFocused` boolean so regaining focus refreshes the 150 ms touch-guard window.
  const registerPickerFocusSeenRef = React.useRef(false);
  if (registerPickerFocusSeenRef.current !== isScreenFocused) {
    registerPickerFocusSeenRef.current = isScreenFocused;
    if (isScreenFocused) {
      registerPickerPressBlockedUntilRef.current =
        getRegisterInteractionNow() + REGISTER_INITIAL_PICKER_PRESS_GUARD_MS;
    }
  }

  // Helper returning true if we are still inside the 150 ms initial focus press-guard window.
  const isRegisterInitialPickerPressBlocked = React.useCallback(() => (
    getRegisterInteractionNow() < registerPickerPressBlockedUntilRef.current
  ), []);

  // Read current theme mode, color palette, safe-area insets, and window dimensions/fontScale.
  const themeMode = useThemeMode();
  const T = useTheme();
  const isDark = themeMode === 'dark';
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();

  // Memoize dynamic theme-aware styles for the registration form.
  const styles = React.useMemo(() => makeStyles(T, isDark, insets, width, fontScale), [T, isDark, insets, width, fontScale]);

  // Resolve the verified external HTTPS URL for the Privacy Policy link.
  const privacyPolicyUrl = resolveLegalUrl(
    getConfiguredPrivacyPolicyUrl(),
    'https://rtx5.orrnn.com/privacy-policy',
  );

  // Resolve the verified external HTTPS URL for the Terms and Conditions link.
  const termsConditionsUrl = resolveLegalUrl(
    getConfiguredTermsUrl(),
    'https://rtx5.orrnn.com/terms-conditions',
  );

  // User-facing fallback message when the demo status service check fails.
  const demoStatusUnavailableMessage =
    demoStatusError?.message || t('Demo account service is temporarily unavailable.');

  // User-facing fallback message when no MT5 demo account groups are returned.
  const demoGroupsUnavailableMessage =
    demoGroupsError?.message || t('No demo group is available for account creation.');

  // Disable the primary Register button while submitting or before the legal consent checkbox is ticked.
  const isRegisterButtonDisabled = isLoading || !termsAccepted;

  // Track mount lifecycle and abort any in-flight login/session commit or focus timer when unmounting.
  React.useEffect(() => {
    registerMountedRef.current = true;

    return () => {
      registerMountedRef.current = false;
      const activeAttempt = activeRegisterAttemptRef.current;
      activeAttempt?.controller.abort();
      cancelBrokerSessionCommitAuthorization(activeAttempt?.authorization);
      activeRegisterAttemptRef.current = null;
      if (fieldFocusTimerRef.current) {
        clearTimeout(fieldFocusTimerRef.current);
      }
    };
  }, []);

  // Reset the Back-navigation lock whenever this screen regains focus.
  React.useEffect(() => {
    if (isScreenFocused) {
      registerBackNavigationStartedRef.current = false;
    }
  }, [isScreenFocused]);

  // Helper that cancels any in-progress registration auto-login and releases its session-commit ticket.
  const cancelActiveRegisterAttempt = React.useCallback(() => {
    const activeAttempt = activeRegisterAttemptRef.current;
    activeAttempt?.controller.abort();
    cancelBrokerSessionCommitAuthorization(activeAttempt?.authorization);
    activeRegisterAttemptRef.current = null;
    registerSubmitInFlightRef.current = false;
  }, []);

  // Fires once when the root registration View lays out, signaling any handoff preview cover that it can fade/hide.
  const handleRegisterRootLayout = React.useCallback(() => {
    if (registerReadyNotifiedRef.current) {
      return;
    }

    registerReadyNotifiedRef.current = true;

    // Notify listeners on the next animation frame so the form's pixels are painted before the cover lifts.
    const notifyAfterPaint = () => {
      notifyRegisterScreenReady(
        Number.isInteger(parsedRegisterLaunchRevision)
          ? parsedRegisterLaunchRevision
          : undefined,
      );
    };

    if (typeof globalThis.requestAnimationFrame === 'function') {
      globalThis.requestAnimationFrame(notifyAfterPaint);
      return;
    }

    setTimeout(notifyAfterPaint, 16);
  }, [parsedRegisterLaunchRevision]);

  // Handles taps on the top-left Back arrow: cancels in-flight work, coordinates launch covers, and navigates back safely.
  const handleRegisterBack = React.useCallback((event: GestureResponderEvent) => {
    // Prevent default browser/gesture actions and stop event bubbling.
    event.preventDefault();
    event.stopPropagation();

    // Abort any running demo registration / auto-login request immediately.
    cancelActiveRegisterAttempt();

    // Ignore duplicate Back taps once Back navigation has already started.
    if (registerBackNavigationStartedRef.current) {
      return;
    }

    // Clear any pending keyboard-scroll timer before leaving the screen.
    if (fieldFocusTimerRef.current) {
      clearTimeout(fieldFocusTimerRef.current);
      fieldFocusTimerRef.current = null;
    }

    // If opened through a root Register launch cover revision, coordinate the smooth return cover with Broker Detail.
    if (Number.isInteger(parsedRegisterLaunchRevision)) {
      const launchSnapshot = registerLaunchController.getSnapshot();
      const backResult = requestRegisterLaunchBack(parsedRegisterLaunchRevision);
      if (
        (backResult === 'pop' || backResult === 'wait' || backResult === 'handled')
        && launchSnapshot.selection
      ) {
        registerBackNavigationStartedRef.current = true;
        showBrokerDetailReturnLaunch(launchSnapshot.selection);
        hideRegisterLaunch(parsedRegisterLaunchRevision);
        scheduleBackNavigationAfterVisualFrame(() => {
          safeRouterBack(router, {
            pathname: '/settings/broker-detail',
            params: launchSnapshot.selection ?? undefined,
          });
        });

        return;
      }

      if (backResult !== 'stale') {
        return;
      }
    }

    // Lock Back navigation and return either to Broker Detail (if `origin === 'broker-detail'`) or Settings.
    registerBackNavigationStartedRef.current = true;
    if (returnsToBrokerDetail) {
      const selection = brokerDetailLaunchController.getSnapshot().selection;
      showBrokerDetailReturnLaunch(selection);
      scheduleBackNavigationAfterVisualFrame(() => {
        safeRouterBack(router, {
          pathname: '/settings/broker-detail',
          params: selection,
        });
      });

      return;
    }

    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, REGISTER_BACK_FALLBACK_HREF);
    });
  }, [cancelActiveRegisterAttempt, parsedRegisterLaunchRevision, returnsToBrokerDetail]);

  // Records the vertical `y` position of each labeled input row inside `formContainer` for keyboard auto-scrolling.
  const handleFieldLayout = React.useCallback((field: RegisterFieldKey) => (event: LayoutChangeEvent) => {
    fieldYPositionsRef.current[field] = event.nativeEvent.layout.y;
  }, []);

  // Smoothly scrolls the form ScrollView so the given input field sits comfortably above the open keyboard.
  const scrollFieldAboveKeyboard = React.useCallback((field: RegisterFieldKey) => {
    const fieldY = fieldYPositionsRef.current[field];
    if (typeof fieldY !== 'number') {
      return;
    }

    scrollViewRef.current?.scrollTo({
      y: Math.max(0, fieldY - REGISTER_FIELD_SCROLL_OFFSET_Y),
      animated: true,
    });
  }, []);

  // Triggered when a TextInput receives focus: waits briefly for keyboard animation, then scrolls the field into view.
  const handleFieldFocus = React.useCallback((field: RegisterFieldKey) => {
    if (field === 'email' || field === 'password') {
      autofillReset.handleFieldFocus(field);
    }

    if (fieldFocusTimerRef.current) {
      clearTimeout(fieldFocusTimerRef.current);
    }

    fieldFocusTimerRef.current = setTimeout(() => {
      scrollFieldAboveKeyboard(field);
    }, REGISTER_FIELD_FOCUS_DELAY_MS);
  }, [autofillReset.handleFieldFocus, scrollFieldAboveKeyboard]);

  // Opens the verified Privacy Policy HTTPS link in the device browser (or shows the URL in an Alert if opening fails).
  const handleOpenPrivacyPolicy = React.useCallback(() => {
    void Linking.openURL(privacyPolicyUrl).catch(() => {
      Alert.alert(t('Privacy Policy'), privacyPolicyUrl);
    });
  }, [privacyPolicyUrl, t]);

  // Opens the verified Terms and Conditions HTTPS link in the device browser (with an Alert fallback).
  const handleOpenTermsAndConditions = React.useCallback(() => {
    void Linking.openURL(termsConditionsUrl).catch(() => {
      Alert.alert(t('Terms and Conditions'), termsConditionsUrl);
    });
  }, [termsConditionsUrl, t]);

  // Main submit handler: validates fields, creates a public Demo account, logs into it, commits session, and navigates.
  const handleRegister = async () => {
    // Ignore duplicate taps while a registration attempt is already running.
    if (registerSubmitInFlightRef.current) {
      return;
    }

    // Guard 1: Block submit if background demo status or demo groups are still loading.
    if (isPreparingDemoAccount) {
      recordAccountJournalEvent('demo account registration blocked: setup still loading', { level: 'error' });
      Alert.alert(
        t('Demo account unavailable'),
        t('Demo account details are still loading. Please try again in a moment.'),
      );

      return;
    }

    // Guard 2: Block submit if the public demo provisioning service is offline or unhealthy.
    if (!isDemoServiceReady) {
      recordAccountJournalEvent(`demo account registration blocked: ${demoStatusUnavailableMessage}`, { level: 'error' });
      Alert.alert(
        t('Demo account unavailable'),
        demoStatusUnavailableMessage,
      );

      return;
    }

    // Guard 3: Ensure a valid MT5 demo account group is selected.
    if (!selectedDemoGroup?.name) {
      recordAccountJournalEvent(`demo account registration blocked: ${demoGroupsUnavailableMessage}`, { level: 'error' });
      Alert.alert(
        t('Demo account unavailable'),
        demoGroupsUnavailableMessage,
      );

      return;
    }

    // Trim text inputs, resolve the selected phone dial code, and parse the numeric starting balance.
    const trimmedFirstName = firstName.trim();
    const trimmedLastName = lastName.trim();
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();
    const selectedPhoneCountry =
      DEMO_COUNTRY_OPTIONS.find((option) => option.code === phoneCountryCode) ?? DEFAULT_DEMO_COUNTRY;
    const trimmedOriginBroker = ORRNN_DEMO_ORIGIN_BROKER.trim();
    const parsedInitialBalance = Number(initialBalance);
    const submissionPhone = formatDemoPhoneForSubmission(selectedPhoneCountry.dialCode, trimmedPhone);

    // Guard 4: Require First Name, Email, and Master Password.
    if (!trimmedFirstName || !trimmedEmail || !password) {
      recordAccountJournalEvent('demo account registration blocked: required fields missing', { level: 'error' });
      Alert.alert(t('Error'), t('Please fill in all required fields'));
      return;
    }

    // Guard 5: Validate email syntax (e.g. "you@example.com").
    if (!isValidEmail(trimmedEmail)) {
      recordAccountJournalEvent('demo account registration blocked: invalid email format', { level: 'error' });
      Alert.alert(t('Error'), t('Please enter a valid email address (e.g. you@example.com)'));
      return;
    }

    // Guard 6: If the user entered a phone number, validate that the full international number has 7-15 digits.
    if (trimmedPhone && !isValidPhoneNumber(submissionPhone ?? trimmedPhone)) {
      recordAccountJournalEvent('demo account registration blocked: invalid phone number', { level: 'error' });
      Alert.alert(t('Error'), t('Please enter a valid phone number (digits only, 7-15 digits)'));
      return;
    }

    // Guard 7: Require explicit user acceptance of Terms & Conditions and Privacy Policy.
    if (!termsAccepted) {
      recordAccountJournalEvent('demo account registration blocked: terms not accepted', { level: 'error' });
      Alert.alert(t('Error'), t('Please accept the terms and conditions'));
      return;
    }

    // Guard 8: Require a positive finite initial deposit balance.
    if (!Number.isFinite(parsedInitialBalance) || parsedInitialBalance <= 0) {
      recordAccountJournalEvent('demo account registration blocked: invalid initial balance', { level: 'error' });
      Alert.alert(t('Error'), t('Please enter a valid initial balance'));
      return;
    }

    // Guard 9: Ensure the app's configured demo broker ID and origin broker constants are present.
    if (!ORRNN_DEMO_BROKER_ID || !trimmedOriginBroker) {
      recordAccountJournalEvent('demo account registration blocked: demo broker contract missing', { level: 'error' });
      Alert.alert(t('Error'), t('Demo account service is temporarily unavailable.'));
      return;
    }

    // Lock in-flight state, turn on spinner, log Journal request, and create a session-commit ticket + AbortController.
    registerSubmitInFlightRef.current = true;
    setIsLoading(true);
    recordAccountJournalEvent('demo account registration requested');
    const commitAuthorization = authorizeBrokerSessionCommit();
    const loginAbortController = new AbortController();
    activeRegisterAttemptRef.current = {
      authorization: commitAuthorization,
      controller: loginAbortController,
    };

    // Helper checking whether the user pressed Back or unmounted while async calls were running.
    const isRegisterAttemptCancelled = () => (
      loginAbortController.signal.aborted || !registerMountedRef.current
    );

    try {
      // Resolve the demo broker's login gateway URL and validated endpoints from the broker directory (refetching if needed).
      let demoAuthRoute = resolveOrrnnDemoBrokerAuthRoute(ORRNN_DEMO_BROKER_ID, brokerServers);
      if (demoAuthRoute.source !== 'broker-directory') {
        const refreshedBrokerServers = await refetchBrokerServers()
          .then((result) => result.data ?? [])
          .catch(() => []);

        if (isRegisterAttemptCancelled()) return;
        demoAuthRoute = resolveOrrnnDemoBrokerAuthRoute(
          ORRNN_DEMO_BROKER_ID,
          refreshedBrokerServers,
        );
      }

      // Fail safely if no validated login server URL or endpoint set exists for the demo broker.
      if (!demoAuthRoute.serverUrl || !demoAuthRoute.endpoints) {
        throw new Error(t('The Orrnn demo broker login server is unavailable.'));
      }

      if (demoAuthRoute.endpoints.brokerId !== ORRNN_DEMO_BROKER_ID) {
        throw new Error(t('The demo broker directory response did not match the configured Orrnn broker.'));
      }

      // Optionally fetch `/broker/config` to read the friendly display `server_name` (falls back cleanly if unavailable).
      let brokerConfig: any = null;
      try {
        brokerConfig = await getBrokerConfig(ORRNN_DEMO_BROKER_ID);
      } catch (e) {
        // Ignore errors, fall back to the demo broker contract.
      }

      if (isRegisterAttemptCancelled()) return;

      // INTEGRATED: Public demo registration uses
      // POST /api/v1/public/demo-account. This endpoint is intentionally
      // unauthenticated; the backend enforces broker_id=orrnn-demo while the
      // app sends the exact API-selected group and public creation DTO.
      const response = await createDemoAccount.mutateAsync({
        group: selectedDemoGroup.name,
        email: trimmedEmail,
        master_pass: password,
        first_name: trimmedFirstName,
        last_name: trimmedLastName || undefined,
        phone: submissionPhone,
        initial_balance: parsedInitialBalance,
        origin_broker: trimmedOriginBroker,
      });

      if (isRegisterAttemptCancelled()) return;

      // Extract the exact created MT5 group and newly assigned numeric account login ID.
      const createdAccountGroup = response.group;
      const createdAccountLogin = String(response.login).trim();
      if (!createdAccountLogin) {
        throw new Error(t('Demo account was created, but the account login was not returned.'));
      }

      // Verify the backend created the account on the expected Orrnn Demo broker.
      const canonicalBrokerId = response.broker_id;
      if (canonicalBrokerId !== ORRNN_DEMO_BROKER_ID) {
        throw new Error(t('Demo account response did not match the configured Orrnn broker.'));
      }

      // Build the trader's full display name and immediately authenticate against the demo broker's login endpoint.
      const accountName = `${trimmedFirstName} ${trimmedLastName}`.trim();
      const authResponse: any = await loginAPI({
        login: response.login,
        password,
        broker_id: canonicalBrokerId,
      }, {
        serverUrl: demoAuthRoute.serverUrl,
        signal: loginAbortController.signal,
      });

      if (isRegisterAttemptCancelled()) return;

      // Extract access/refresh tokens and confirm the authenticated login matches the newly created demo account login.
      const sessionToken = authResponse.access_token ?? authResponse.token ?? '';
      const sessionRefreshToken = authResponse.refresh_token ?? authResponse.refreshToken ?? '';
      const authenticatedAccountLogin = String(
        authResponse.account_login ??
        authResponse.accountLogin ??
        authResponse.user?.account_login ??
        createdAccountLogin,
      ).trim();

      if (authenticatedAccountLogin !== createdAccountLogin) {
        throw new Error(t('Demo account login did not match the newly created account.'));
      }

      const sessionLogin = authenticatedAccountLogin;

      // Compute token expiration ISO timestamp from `expires_at` (epoch s/ms) or `expires_in` (seconds, default 24h).
      let sessionExpiresAt = new Date(Date.now() + 86400 * 1000).toISOString();
      if (typeof authResponse.expires_at === 'number' && authResponse.expires_at > 0) {
        const ms = authResponse.expires_at > 1e12 ? authResponse.expires_at : authResponse.expires_at * 1000;
        sessionExpiresAt = new Date(ms).toISOString();
      } else {
        const expiresInSec = typeof authResponse.expires_in === 'number' ? authResponse.expires_in : 86400;
        sessionExpiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
      }

      // Fail closed if the login response omitted the session access token.
      if (!sessionToken) {
        throw new Error(t('Demo account was created, but the login token was not returned.'));
      }

      // Stamp the canonical account environment as `'demo'` with `'demo-registration'` provenance.
      const demoRegistrationSource: AccountEnvironmentSource = 'demo-registration';
      const initialAccountEnvironment = mergeAccountEnvironment(null, {
        accountKey: buildAccountEnvironmentKey(canonicalBrokerId, String(sessionLogin)),
        resolved: 'demo',
        source: demoRegistrationSource,
        allowInitialFallback: true,
      })!;

      // Atomically save tokens in SecureStore and activate the newly created demo session across the app.
      const committedSession = await commitBrokerSession({
        session: {
          brokerId: demoAuthRoute.endpoints.brokerId,
          accountLogin: String(sessionLogin),
          apiBase: demoAuthRoute.endpoints.apiBase,
          feedWsBase: demoAuthRoute.endpoints.feedWsBase,
          tradeWsBase: demoAuthRoute.endpoints.tradeWsBase,
          feedStatusUrl: demoAuthRoute.endpoints.feedStatusUrl,
          servicesDomain: demoAuthRoute.endpoints.servicesDomain,
          configVersion: demoAuthRoute.endpoints.configVersion,
          investor: isInvestorReadOnlySession(authResponse),
        },
        credentials: {
          accessToken: sessionToken,
          refreshToken: sessionRefreshToken,
          expiresAt: sessionExpiresAt,
        },
        account: {
          name: accountName,
          serverName: brokerConfig?.server_name || canonicalBrokerId,
          logoUrl: demoAuthRoute.logoUrl,
          accountType: initialAccountEnvironment.accountType,
          accountEnvironmentSource: initialAccountEnvironment.accountEnvironmentSource,
        },
      }, commitAuthorization);

      // Record a success entry in the Terminal Journal for the newly created and signed-in demo account.
      recordAccountJournalEvent(`demo account created and signed in on ${canonicalBrokerId}`, {
        level: 'success',
        accountLogin: sessionLogin,
      });

      // Persist the new demo account in the directory + secure-store the
      // master password so the user can switch back to it from the Accounts
      // screen without re-typing credentials.
      const savedLogin = String(sessionLogin);
      upsertSavedAccount({
        login: savedLogin,
        name: accountName,
        brokerId: canonicalBrokerId,
        server: brokerConfig?.server_name || canonicalBrokerId,
        serverUrl: demoAuthRoute.serverUrl,
        logoUrl: demoAuthRoute.logoUrl,
        accountType: initialAccountEnvironment.accountType,
        accountEnvironmentSource: initialAccountEnvironment.accountEnvironmentSource,
        rawGroup: createdAccountGroup,
        lastUsedAt: Date.now(),
        hasCredentials: true,
      });

      setSavedAccountPassword(canonicalBrokerId, savedLogin, password).catch((err) => {
        console.error('[Register] Failed to persist saved-account credential', redactAuthPayload(err));
      });
      void saveSavedLoginCredentials(
        {
          broker: canonicalBrokerId,
          server_url: demoAuthRoute.serverUrl,
          logo_url: demoAuthRoute.logoUrl,
          login: savedLogin,
          pass: password,
        },
        { getItem: getSecureItemAsync, setItem: setSecureItemAsync },
      ).catch(() => undefined);

      // Invalidate cached queries
      void invalidateSessionQueryRoots(
        queryClient,
        committedSession.session.cacheNamespace,
        ['accountDetail', 'brokerConfig'],
      );

      // Resume any pending Trade / Order Ticket intent that brought the user into registration, or navigate back/home.
      const pendingTradeIntent = consumePendingTradeAuthIntent();
      if (
        pendingTradeIntent?.symbol &&
        (
          pendingTradeIntent.kind === 'order-ticket' ||
          pendingTradeIntent.kind === 'market-order' ||
          pendingTradeIntent.kind === 'pending-order'
        )
      ) {
        router.replace({
          pathname: '/trade/order-ticket',
          params: {
            symbol: pendingTradeIntent.symbol,
            ...(pendingTradeIntent.side ? { side: pendingTradeIntent.side } : {}),
            ...(pendingTradeIntent.origin ? { origin: pendingTradeIntent.origin } : {}),
          },
        });
      } else if (pendingTradeIntent) {
        router.replace('/(tabs)/trade');
      } else {
        safeRouterBack(router, '/');
      }
    } catch (error: any) {
      // Quietly exit if unmounted, aborted on Back press, or superseded by a newer session commit.
      if (
        !registerMountedRef.current ||
        isLoginRequestAbortedError(error) ||
        isStaleBrokerSessionCommitError(error)
      ) {
        return;
      }

      // Redact any sensitive strings before logging to the Terminal Journal and displaying a native Alert.
      const safeErrorMessage = redactSensitiveString(
        typeof error?.message === 'string' && error.message.trim()
          ? error.message
          : t('Unable to register account.'),
      );

      recordAccountJournalEvent(`demo account registration failed: ${safeErrorMessage}`, {
        level: 'error',
      });

      Alert.alert(t('Registration Failed'), safeErrorMessage);
    } finally {
      // Release the commit ticket, clear in-flight refs, and stop the button loading spinner if still mounted.
      cancelBrokerSessionCommitAuthorization(commitAuthorization);
      if (activeRegisterAttemptRef.current?.authorization === commitAuthorization) {
        activeRegisterAttemptRef.current = null;
      }

      registerSubmitInFlightRef.current = false;
      if (registerMountedRef.current) {
        setIsLoading(false);
      }
    }
  };

  // Score password strength from 0 to 4 based on length >= 8, uppercase letter, digit, and special symbol.
  const passwordStrengthScore = [
    password.length >= 8,
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;

  // Number of colored strength segments (0 to 4) lit up below the password input.
  const visiblePasswordStrengthScore = password ? passwordStrengthScore : 0;

  // Human-readable strength label ('Weak', 'Medium', or 'Strong') translated into the active language.
  const passwordStrengthLabel = !password
    ? ''
    : passwordStrengthScore >= 3
      ? t('Strong')
      : passwordStrengthScore >= 2
        ? t('Medium')
        : t('Weak');

  // Bar/text color matching password strength: green for Strong, amber for Medium, red for Weak, slate when empty.
  const passwordStrengthColor = !password
    ? '#64748B'
    : passwordStrengthScore >= 3
      ? '#22C55E'
      : passwordStrengthScore >= 2
        ? '#F59E0B'
        : '#EF4444';

  // Read-only currency and leverage derived directly from the selected MT5 demo account group.
  const selectedCurrency = selectedDemoGroup?.currency || 'USD';
  const selectedLeverage = selectedDemoGroup?.leverage;

  // Look up the active country option object (label, 2-letter code, dialCode) for the phone prefix button.
  const selectedPhoneCountry =
    DEMO_COUNTRY_OPTIONS.find((option) => option.code === phoneCountryCode) ?? DEFAULT_DEMO_COUNTRY;

  // Marks an ActionSheet picker host as mounted on first open so it stays ready without slowing down initial render.
  const mountPickerHost = React.useCallback((key: RegisterPickerHostKey) => {
    setMountedPickerHosts((current) => (
      current[key] ? current : { ...current, [key]: true }
    ));
  }, []);

  // True once the Phone Country Code picker has been opened at least once.
  const phoneCountryPickerMounted = mountedPickerHosts.phoneCountry || phoneCountryPickerOpen;

  // Build searchable country-code ActionSheet rows (e.g. "+91 India" / "IN") only after the sheet mounts.
  const phoneCountryPickerActions = React.useMemo(
    () => phoneCountryPickerMounted ? DEMO_COUNTRY_OPTIONS.map((option) => ({
      label: `${option.dialCode} ${t(option.label)}`,
      subtitle: option.code,
      onPress: () => setPhoneCountryCode(option.code),
    })) : [],
    [phoneCountryPickerMounted, t],
  );

  // Opens the Phone Country Code picker sheet (dismissing any open text keyboard first).
  const handleOpenPhoneCountryPicker = React.useCallback(() => {
    if (isRegisterInitialPickerPressBlocked()) {
      return;
    }

    Keyboard.dismiss();
    handleFieldFocus('phone');
    mountPickerHost('phoneCountry');
    setPhoneCountryPickerOpen(true);
  }, [handleFieldFocus, isRegisterInitialPickerPressBlocked, mountPickerHost]);

  // True once the Demo Group picker has been opened at least once.
  const groupPickerMounted = mountedPickerHosts.group || groupPickerOpen;

  // Build searchable Demo Group ActionSheet rows (showing group name and "Currency / 1:Leverage" subtitle).
  const groupPickerActions = React.useMemo(
    () => groupPickerMounted ? demoGroupOptions.map((group) => ({
      label: group.name,
      subtitle: `${group.currency} / 1:${group.leverage}`,
      onPress: () => setSelectedGroupName(group.name),
    })) : [],
    [demoGroupOptions, groupPickerMounted],
  );

  // Opens the Demo Group picker sheet when groups are available and outside the initial 150 ms focus guard.
  const handleOpenGroupPicker = React.useCallback(() => {
    if (isRegisterInitialPickerPressBlocked()) {
      return;
    }

    if (demoGroupOptions.length === 0) {
      return;
    }

    Keyboard.dismiss();
    mountPickerHost('group');
    setGroupPickerOpen(true);
  }, [demoGroupOptions.length, isRegisterInitialPickerPressBlocked, mountPickerHost]);

  // Derived theme colors for field icons, selection cursors, placeholders, Back arrow, and web autofill override.
  const fieldIconColor = isDark ? T.textSub : T.textMuted;
  const fieldAccentColor = isDark ? T.accent : T.trading.buy.primary;
  const fieldPlaceholderColor = T.textMuted;
  const heroBackIconColor = T.text;
  const autofillBackgroundColor = isDark ? T.bg : REGISTER_QUOTES_LIGHT_BACKGROUND;

  // This component is also a direct root route, so it may remain mounted below
  // a newer screen. Keep hook state intact while dropping the full form tree;
  // when focused, render the full Demo Account registration screen and lazy-mounted picker sheets.
  if (!isScreenFocused) {
    return null;
  }

  return (
    <>
      {/* Hide Expo Router's default Stack header because we draw a custom "Demo Account" header row below. */}
      <Stack.Screen options={{ headerShown: false }} />

      {/* On Web, override browser autofill highlight colors so inputs match our dark/light theme background. */}
      {Platform.OS === 'web' && (
        // @ts-ignore - Web only CSS injection
        <style>{`
          input:-webkit-autofill,
          input:-webkit-autofill:hover, 
          input:-webkit-autofill:focus, 
          input:-webkit-autofill:active {
              -webkit-box-shadow: 0 0 0 1000px ${autofillBackgroundColor} inset !important;
              -webkit-text-fill-color: ${T.text} !important;
              transition: background-color 5000s ease-in-out 0s;
          }
        `}</style>
      )}

      {/* Root screen View that notifies `handleRegisterRootLayout` on first layout so any preview cover lifts away. */}
      <View style={styles.bg} onLayout={handleRegisterRootLayout}>
        {/* Top navigation bar with a custom SVG Back arrow, centered "Demo Account" title, and symmetrical right spacer. */}
        <View style={styles.headerRow}>
          {/* Fast-responding Back button that cancels active registration attempts and pops cleanly back to origin. */}
          <Pressable
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={handleRegisterBack}
            accessibilityRole="button"
            accessibilityLabel={t('Back')}
            activateOnPressIn
            activateOnTouchStart
            latencyLabel="register.back"
            latencyBudgetMs={50}
            unstable_pressDelay={0}
            style={styles.headerBackButton}
          >
            {/* Crisp 24x24 vector left-arrow SVG icon matching RegisterHandoffPreview geometry. */}
            <Svg width={24} height={24} viewBox="0 0 24 24" pointerEvents="none">
              <Path d="M19 12H5M12 5l-7 7 7 7" fill="none" stroke={heroBackIconColor}
                strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </Pressable>

          {/* Centered header title ("Demo Account"). */}
          <Text style={styles.headerTitle} numberOfLines={1}>Demo Account</Text>

          {/* Empty 44x44 spacer balancing the 44x44 Back button so the title stays perfectly centered. */}
          <View style={styles.headerRightSpacer} />
        </View>

        {/* Keyboard-avoiding wrapper on iOS (Android root padding is owned by AndroidKeyboardInsetHost). */}
        <KeyboardAvoidingView
          style={styles.container}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          enabled={Platform.OS === 'ios'}
        >
          {/* Scrollable form container with extra bottom padding so lower inputs can scroll clear of the keyboard. */}
          <ScrollView
            ref={scrollViewRef}
            canCancelContentTouches={Platform.OS === 'ios'}
            contentContainerStyle={styles.scrollContent}
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            keyboardShouldPersistTaps="always"
          >

            {/* Centered responsive form column (max width 760px). */}
            <View style={styles.formContainer}>
              {/* ── First Name Field (Required) ── */}
              <View style={styles.inputRow} onLayout={handleFieldLayout('firstName')}>
                <Text style={styles.inputLabel}>{t('First name')}</Text>
                <View style={styles.inputShell}>
                  <Ionicons name="person-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                  <TextInput
                    style={[styles.input, { outlineStyle: 'none', outlineWidth: 0 }] as any}
                    value={firstName}
                    placeholder={t('Enter first name')}
                    placeholderTextColor={fieldPlaceholderColor}
                    onChangeText={setFirstName}
                    onFocus={() => handleFieldFocus('firstName')}
                    autoCapitalize="words"
                    selectionColor={fieldAccentColor}
                    cursorColor={fieldAccentColor}
                    underlineColorAndroid="transparent"
                    importantForAutofill={"no" as any}
                    autoComplete="name"
                    textContentType="name"
                    spellCheck={false}
                    autoCorrect={false}
                    disableFullscreenUI={true}
                  />
                </View>
              </View>

              {/* ── Last Name Field (Optional) ── */}
              <View style={styles.inputRow} onLayout={handleFieldLayout('lastName')}>
                <Text style={styles.inputLabel}>
                  {t('Last name')} <Text style={styles.inputOptionalLabel}>({t('optional')})</Text>
                </Text>
                <View style={styles.inputShell}>
                  <Ionicons name="id-card-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                  <TextInput
                    style={[styles.input, { outlineStyle: 'none', outlineWidth: 0 }] as any}
                    value={lastName}
                    placeholder={t('Enter last name')}
                    placeholderTextColor={fieldPlaceholderColor}
                    onChangeText={setLastName}
                    onFocus={() => handleFieldFocus('lastName')}
                    autoCapitalize="words"
                    selectionColor={fieldAccentColor}
                    cursorColor={fieldAccentColor}
                    underlineColorAndroid="transparent"
                    importantForAutofill={"no" as any}
                    autoComplete="name-family"
                    textContentType="familyName"
                    spellCheck={false}
                    autoCorrect={false}
                    disableFullscreenUI={true}
                  />
                </View>
              </View>

              {/* ── Email Address Field (Required) ── */}
              <View style={styles.inputRow} onLayout={handleFieldLayout('email')}>
                <Text style={styles.inputLabel}>{t('Email')}</Text>
                <View style={styles.inputShell}>
                  <Ionicons name="mail-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                  <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                    {autofillReset.isFieldShielded('email') ? (
                      <Text pointerEvents="none" numberOfLines={1} style={{ position: 'absolute', left: 0, right: 0, color: fieldPlaceholderColor, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.medium }}>
                        {t('Enter email address')}
                      </Text>
                    ) : null}
                    {autofillReset.showFieldFallbackCaret('email') ? (
                      <View pointerEvents="none" style={{ position: 'absolute', left: 1, width: 2, height: 22, borderRadius: 1, backgroundColor: fieldAccentColor }} />
                    ) : null}
                    <TextInput
                      key={autofillReset.getFieldKey('email')}
                      ref={emailInputRef}
                      style={[styles.input, { outlineStyle: 'none', outlineWidth: 0 }, autofillReset.getFieldShieldStyle('email')] as any}
                      value={email}
                      placeholder={t('Enter email address')}
                      placeholderTextColor={fieldPlaceholderColor}
                      onChangeText={(next) => {
                        setEmail(next);
                        autofillReset.handleFieldChange('email', next);
                      }}
                      onFocus={() => handleFieldFocus('email')}
                      onBlur={() => autofillReset.handleFieldBlur('email')}
                      autoCapitalize="none"
                      keyboardType="email-address"
                      selectionColor={fieldAccentColor}
                      cursorColor={fieldAccentColor}
                      underlineColorAndroid="transparent"
                      importantForAutofill={"no" as any}
                      autoComplete="email"
                      textContentType="emailAddress"
                      spellCheck={false}
                      autoCorrect={false}
                      disableFullscreenUI={true}
                    />
                  </View>
                </View>
              </View>

              {/* ── Phone Number Field with Country Dial-Code Picker (Optional) ── */}
              <View style={styles.inputRow} onLayout={handleFieldLayout('phone')}>
                <Text style={styles.inputLabel}>{t('Phone')}</Text>
                <View style={styles.inputShell}>
                  <Ionicons name="call-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />

                  {/* Country dial-code button (e.g. "+1", "+91") that opens the searchable Country Code ActionSheet. */}
                  <Pressable
                    style={({ pressed }) => [
                      styles.phoneCodeButton,
                      pressed && styles.inputShellPressed,
                    ]}
                    onPress={handleOpenPhoneCountryPicker}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    latencyLabel="register.phoneCountry.open"
                    accessibilityRole="button"
                    accessibilityLabel={t('Phone country code')}
                    accessibilityState={{ expanded: phoneCountryPickerOpen }}
                  >
                    <Text style={styles.phoneCodeText} numberOfLines={1}>
                      {selectedPhoneCountry.dialCode}
                    </Text>
                    <Ionicons name="chevron-down" size={16} color={fieldIconColor} />
                  </Pressable>

                  {/* Vertical divider separating the dial-code button from the phone digits input. */}
                  <View style={styles.phoneCodeDivider} />

                  {/* Phone keypad TextInput for entering local subscriber digits. */}
                  <TextInput
                    style={[styles.input, { outlineStyle: 'none', outlineWidth: 0 }] as any}
                    value={phone}
                    onChangeText={setPhone}
                    onFocus={() => handleFieldFocus('phone')}
                    keyboardType="phone-pad"
                    selectionColor={fieldAccentColor}
                    cursorColor={fieldAccentColor}
                    underlineColorAndroid="transparent"
                    importantForAutofill={"no" as any}
                    autoComplete="tel"
                    textContentType="telephoneNumber"
                    spellCheck={false}
                    autoCorrect={false}
                    disableFullscreenUI={true}
                  />
                </View>
              </View>

              {/* ── Master Password Field with Show/Hide Toggle & 4-Bar Strength Meter ── */}
              <View style={styles.inputRow} onLayout={handleFieldLayout('password')}>
                <Text style={styles.inputLabel}>{t('Master password')}</Text>
                <View style={styles.inputShell}>
                  <Ionicons name="lock-closed-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                  <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                    {autofillReset.showFieldFallbackCaret('password') ? (
                      <View pointerEvents="none" style={{ position: 'absolute', left: 1, width: 2, height: 22, borderRadius: 1, backgroundColor: fieldAccentColor }} />
                    ) : null}
                    <TextInput
                      key={autofillReset.getFieldKey('password')}
                      ref={passwordInputRef}
                      style={[styles.input, { outlineStyle: 'none', outlineWidth: 0 }, autofillReset.getFieldShieldStyle('password')] as any}
                      value={password}
                      onChangeText={(next) => {
                        setPassword(next);
                        autofillReset.handleFieldChange('password', next);
                      }}
                      onFocus={() => handleFieldFocus('password')}
                      onBlur={() => autofillReset.handleFieldBlur('password')}
                      autoCapitalize="none"
                      secureTextEntry={!showPassword}
                      selectionColor={fieldAccentColor}
                      cursorColor={fieldAccentColor}
                      underlineColorAndroid="transparent"
                      importantForAutofill={"no" as any}
                      autoComplete="off"
                      textContentType="none"
                      spellCheck={false}
                      autoCorrect={false}
                      disableFullscreenUI={true}
                    />
                  </View>

                  {/* Eye button toggling plain-text vs. masked password visibility. */}
                  <Pressable onPress={() => setShowPassword(!showPassword)} hitSlop={15} style={styles.eyeIconBtn}>
                    <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={21} color={fieldIconColor} />
                  </Pressable>
                </View>

                {/* Four horizontal strength segments that light up in red, amber, or green as password criteria are met. */}
                <View style={styles.passwordStrengthRow}>
                  {[0, 1, 2, 3].map((level) => (
                    <View
                      key={level}
                      style={[
                        styles.passwordStrengthBar,
                        level < visiblePasswordStrengthScore && { backgroundColor: passwordStrengthColor },
                      ]}
                    />
                  ))}
                </View>

                {/* Textual password strength indicator ("Password strength: Weak / Medium / Strong"). */}
                <Text style={styles.passwordStrengthText}>
                  {t('Password strength:')} <Text style={{ color: passwordStrengthColor }}>{passwordStrengthLabel}</Text>
                </Text>
              </View>

              {/* ── Read-Only Currency & Leverage Side-by-Side Row (Derived from Selected Demo Group) ── */}
              <View style={styles.twoColumnRow}>
                {/* Left column displaying the selected demo group's account currency (e.g. "USD"). */}
                <View style={styles.twoColumnCell}>
                  <Text style={styles.inputLabel}>{t('Currency')}</Text>
                  <View style={styles.inputShell}>
                    <Ionicons name="cash-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                    <Text style={styles.selectValue} numberOfLines={1}>{selectedCurrency}</Text>
                  </View>
                </View>

                {/* Right column displaying the selected demo group's leverage ratio (e.g. "1:100"). */}
                <View style={styles.twoColumnCell}>
                  <Text style={styles.inputLabel}>{t('Leverage')}</Text>
                  <View style={styles.inputShell}>
                    <Ionicons name="speedometer-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                    <Text style={styles.selectValue} numberOfLines={1}>
                      {selectedLeverage ? `1:${selectedLeverage}` : '--'}
                    </Text>
                  </View>
                </View>
              </View>

              {/* ── Initial Virtual Deposit Balance Field ── */}
              <View style={styles.inputRow} onLayout={handleFieldLayout('initialBalance')}>
                <Text style={styles.inputLabel}>{t('Initial balance')}</Text>
                <View style={styles.inputShell}>
                  <Ionicons name="wallet-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                  <TextInput
                    style={[styles.input, { outlineStyle: 'none', outlineWidth: 0 }] as any}
                    value={initialBalance}
                    onChangeText={setInitialBalance}
                    onFocus={() => handleFieldFocus('initialBalance')}
                    keyboardType="numeric"
                    selectionColor={fieldAccentColor}
                    cursorColor={fieldAccentColor}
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

              {/* ── Read-Only Origin Broker Contract Field ── */}
              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>{t('Origin broker')}</Text>
                <View style={styles.inputShell}>
                  <Ionicons name="business-outline" size={21} color={fieldIconColor} style={styles.inputRowIcon} />
                  <Text style={styles.selectValue} numberOfLines={1}>
                    {ORRNN_DEMO_ORIGIN_BROKER || t('Not configured')}
                  </Text>
                </View>
              </View>

              {/* ── Selectable MT5 Demo Group Picker Row ── */}
              <View style={styles.inputRow}>
                <Text style={styles.inputLabel}>{t('Group')}</Text>
                <Pressable
                  style={({ pressed }) => [
                    styles.inputShell,
                    pressed && styles.inputShellPressed,
                  ]}
                  onPress={handleOpenGroupPicker}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  latencyLabel="register.group.open"
                  accessibilityRole="button"
                  accessibilityLabel={t('Group')}
                  accessibilityState={{
                    expanded: groupPickerOpen,
                    disabled: demoGroupOptions.length === 0,
                  }}
                  disabled={demoGroupOptions.length === 0}
                >
                  <Ionicons name="shield-checkmark-outline" size={21} color={fieldAccentColor} style={styles.inputRowIcon} />
                  <Text style={styles.selectValue} numberOfLines={1}>
                    {selectedDemoGroup?.name ?? t('Demo groups unavailable')}
                  </Text>
                  <Ionicons name="chevron-down" size={20} color={fieldIconColor} />
                </Pressable>
              </View>

              {/* ── Legal Consent Checkbox Row (Terms & Conditions + Privacy Policy Links) ── */}
              <View style={styles.termsRow}>
                {/* Touchable checkbox square toggling `termsAccepted`. */}
                <Pressable
                  onPress={() => setTermsAccepted((value) => !value)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <View style={[styles.checkbox, termsAccepted && styles.checkboxChecked]}>
                    {termsAccepted && <Ionicons name="checkmark" size={17} color="#ffffff" />}
                  </View>
                </Pressable>

                {/* Legal consent sentence with tappable inline links for Terms and Privacy Policy. */}
                <Text style={styles.termsText}>
                  {t('I agree to the')}{' '}
                  <Text
                    style={styles.linkText}
                    onPress={handleOpenTermsAndConditions}
                  >
                    {t('Terms and Conditions')}
                  </Text>
                  {' '}{t('and')}{' '}
                  <Text
                    style={styles.linkText}
                    onPress={handleOpenPrivacyPolicy}
                  >
                    {t('Privacy Policy')}
                  </Text>
                  .
                </Text>
              </View>

              {/* ── Primary Blue-Gradient "Register a demo account" Submit Button ── */}
              <Pressable
                style={({ pressed }) => [
                  styles.registerBtn,
                  isRegisterButtonDisabled && styles.registerBtnDisabled,
                  (pressed && !isRegisterButtonDisabled) && styles.registerBtnPressed
                ]}
                onPress={handleRegister}
                disabled={isRegisterButtonDisabled}
                journalActionLabel="pressed Register demo account button"
                journalActionSource="Actions"
              >
                {/* Diagonal blue gradient filling the submit button surface. */}
                <LinearGradient
                  colors={['#1597FF', '#006DFF']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.registerGradient}
                >
                  {/* Show a white loading spinner during account creation/sign-in; otherwise show button label. */}
                  {isLoading ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={styles.registerBtnText}>{registerButtonLabel}</Text>
                  )}
                </LinearGradient>
              </Pressable>
            </View>

          </ScrollView>
        </KeyboardAvoidingView>

        {/* Lazy-mounted searchable ActionSheet for choosing the Phone Country Dial Code. */}
        {phoneCountryPickerMounted ? (
          <ActionSheet
            visible={phoneCountryPickerOpen}
            title={t('Phone country code')}
            actions={phoneCountryPickerActions}
            onClose={() => setPhoneCountryPickerOpen(false)}
            searchable
            searchPlaceholder={t('Search country codes...')}
            detent="large"
            instantOpen
            runActionAfterClose={false}
            androidKeyboardAvoidance="resize"
          />
        ) : null}

        {/* Lazy-mounted searchable ActionSheet for choosing the MT5 Demo Account Group. */}
        {groupPickerMounted ? (
          <ActionSheet
            visible={groupPickerOpen}
            title={t('Group')}
            actions={groupPickerActions}
            onClose={() => setGroupPickerOpen(false)}
            searchable
            searchPlaceholder={t('Search groups...')}
            detent="large"
            instantOpen
            runActionAfterClose={false}
            androidKeyboardAvoidance="resize"
          />
        ) : null}
      </View>
    </>
  );
}

// Dynamic theme + register layout.
// Builds responsive, safe-area-aware, light/dark-mode styles for LegacyRegisterScreen.
function makeStyles(T: ThemeColors, isDark: boolean, insets: EdgeInsets, width: number, fontScale: number) {
  // Soft light background (#F2F4F8) in light mode, or theme dark background in dark mode.
  const pageBg = isDark ? T.bg : REGISTER_QUOTES_LIGHT_BACKGROUND;

  // Elevated card/input surface color: glass2 in dark mode, pure white in light mode.
  const surface = isDark ? T.glass2 : '#FFFFFF';

  // Subtle tinted inner surface used for badges and the phone dial-code button.
  const raisedSurface = isDark ? T.glass1 : 'rgba(15,23,42,0.04)';

  // Highlight surface tint applied to selected group rows.
  const selectedSurface = isDark ? T.glass3 : 'rgba(37,99,235,0.06)';

  // Hairline divider color used under the header bar and between list items.
  const divider = isDark ? T.borderSubtle : 'rgba(15,23,42,0.07)';

  // Standard input card border color.
  const border = isDark ? T.border : '#DFE7F1';

  // Slightly stronger border color for prominent cards.
  const borderStrong = isDark ? T.borderMedium : '#D8E2EF';

  // Primary interactive blue color for checkboxes, links, and button accents.
  const primaryBlue = isDark ? T.accent : T.trading.buy.primary;

  // High-contrast label color above each input row.
  const heroTitleColor = isDark ? '#FFFFFF' : T.text;

  // Secondary muted text color for optional tags and legal copy.
  const secondaryText = T.textSub;

  // Primary input value text color.
  const fieldText = T.text;

  // Muted caption text color (used for password strength caption and uppercase section titles).
  const mutedText = T.textMuted;

  // Subtle blue tint behind the unchecked legal consent checkbox.
  const actionTintBg = isDark ? raisedSurface : 'rgba(37,99,235,0.08)';

  // Stack Currency and Leverage vertically instead of side-by-side on narrow phones (<360px) or large accessibility text (>1.3x).
  const singleColumn = width - insets.left - insets.right < 360 || fontScale > 1.3;

  // Create and return the StyleSheet object for the registration screen.
  return StyleSheet.create({
    // Full-screen root container padded clear of the top status bar and left/right display cutouts.
    bg: {
      flex: 1,
      backgroundColor: pageBg,
      paddingTop: insets.top,
      paddingLeft: insets.left,
      paddingRight: insets.right,
    },

    // Flex wrapper around the form's KeyboardAvoidingView.
    container: {
      flex: 1,
    },

    // Top navigation bar with bottom hairline border holding Back button, "Demo Account" title, and right spacer.
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 8,
      backgroundColor: pageBg,
      borderBottomWidth: 1,
      borderBottomColor: divider,
      zIndex: 10,
      elevation: 0,
    },

    // 44x44 touch target for the left SVG Back arrow button.
    headerBackButton: {
      width: 44,
      height: 44,
      alignSelf: 'center',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 0,
      flexShrink: 0,
    },

    // Centered 17px medium-weight header title ("Demo Account").
    headerTitle: {
      color: T.text,
      flex: 1,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: 22,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      textAlign: 'center',
      paddingHorizontal: 12,
    },

    // Empty 44x44 right-side box keeping `headerTitle` visually centered across the screen width.
    headerRightSpacer: {
      width: 44,
      height: 44,
      flexShrink: 0,
    },

    // ScrollView content padding with generous bottom clearance so focused lower inputs clear the keyboard.
    scrollContent: {
      paddingBottom: REGISTER_KEYBOARD_BOTTOM_PADDING + insets.bottom,
      paddingTop: 16,
    },

    // Centered responsive column (max 760px wide) containing all registration form rows.
    formContainer: {
      position: 'relative',
      paddingHorizontal: width - insets.left - insets.right < 360 ? 16 : 24,
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
    },

    // Informational banner card style for inline service status messages.
    inlineStatus: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginBottom: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: isDark ? border : 'rgba(59,130,246,0.18)',
      backgroundColor: isDark ? surface : 'rgba(59,130,246,0.06)',
    },

    // Red-tinted error override for `inlineStatus`.
    inlineStatusError: {
      borderColor: isDark ? 'rgba(239,68,68,0.32)' : 'rgba(239,68,68,0.22)',
      backgroundColor: isDark ? 'rgba(239,68,68,0.10)' : 'rgba(239,68,68,0.06)',
    },

    // 30x30 rounded icon badge inside `inlineStatus`.
    inlineStatusIcon: {
      width: 30,
      height: 30,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? raisedSurface : 'rgba(255,255,255,0.7)',
    },

    // Flexible text column inside `inlineStatus`.
    inlineStatusBody: {
      flex: 1,
      minWidth: 0,
    },

    // Bold 13px title inside `inlineStatus`.
    inlineStatusTitle: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Secondary 11px description inside `inlineStatus`.
    inlineStatusText: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      marginTop: 2,
    },

    // Compact retry button inside `inlineStatus`.
    inlineRetryBtn: {
      minWidth: 64,
      minHeight: 34,
      paddingVertical: 6,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
      backgroundColor: T.accent,
    },

    // White 12px label inside `inlineRetryBtn`.
    inlineRetryBtnText: {
      color: '#ffffff',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Centered empty/error state gate card style.
    statusGate: {
      marginHorizontal: 20,
      marginTop: 40,
      minHeight: 180,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
      paddingVertical: 24,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: isDark ? border : T.borderMedium,
      backgroundColor: isDark ? surface : T.glass1,
    },

    // 56x56 circular icon holder inside `statusGate`.
    statusGateIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 14,
      backgroundColor: isDark ? raisedSurface : T.glass2,
    },

    // Bold 16px heading inside `statusGate`.
    statusGateTitle: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
      marginTop: 10,
    },

    // Muted 13px body copy inside `statusGate`.
    statusGateText: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      textAlign: 'center',
      marginTop: 8,
    },

    // Primary retry button inside `statusGate`.
    retryBtn: {
      backgroundColor: T.accent,
      minWidth: 120,
      minHeight: 44,
      paddingVertical: 10,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 18,
      paddingHorizontal: 20,
    },

    // Pressed opacity state for `retryBtn`.
    retryBtnPressed: {
      opacity: 0.85,
    },

    // White 14px semi-bold label inside `retryBtn`.
    retryBtnText: {
      color: '#ffffff',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Outer spacing wrapper for an inline group selector card.
    groupSelector: {
      paddingTop: 0,
      paddingBottom: 12,
      backgroundColor: 'transparent',
    },

    // Rounded elevated card surface for inline group selection lists.
    groupSurface: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: borderStrong,
      backgroundColor: surface,
      overflow: 'hidden',
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0 : 0.06,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: isDark ? 0 : 2,
    },

    // Header row inside `groupSurface`.
    groupHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },

    // 36x36 rounded icon badge inside `groupHeaderRow`.
    groupHeaderIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? raisedSurface : 'rgba(37,99,235,0.10)',
    },

    // Flexible title/subtitle stack inside `groupHeaderRow`.
    groupHeaderCopy: {
      flex: 1,
      minWidth: 0,
    },

    // Small 11px uppercase section label above group name.
    groupSectionLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
    },

    // Bold 14px subtitle displaying active group summary.
    groupSectionSubtitle: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
    },

    // Pill badge displaying the count of available demo groups.
    groupSectionCount: {
      minWidth: 28,
      minHeight: 28,
      paddingVertical: 2,
      borderRadius: 14,
      overflow: 'hidden',
      textAlign: 'center',
      textAlignVertical: 'center',
      color: T.text,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      backgroundColor: isDark ? raisedSurface : 'rgba(148,163,184,0.14)',
    },

    // List container separated from `groupHeaderRow` by a top hairline border.
    groupOptions: {
      borderTopWidth: 1,
      borderTopColor: isDark ? divider : 'rgba(15,23,42,0.08)',
    },

    // Loading placeholder row inside `groupOptions`.
    groupLoadingOption: {
      minHeight: 64,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },

    // Muted 12px loading label inside `groupLoadingOption`.
    groupLoadingText: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Individual selectable group row style.
    groupOption: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 64,
      gap: 10,
      paddingVertical: 10,
      paddingHorizontal: 14,
    },

    // Highlighted background tint when a group row is selected.
    groupOptionSelected: {
      backgroundColor: selectedSurface,
    },

    // Circular 22x22 radio button indicator on a group row.
    groupRadio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: isDark ? T.borderHi : 'rgba(100,116,139,0.38)',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Filled accent radio indicator when a group row is selected.
    groupRadioSelected: {
      borderColor: T.accent,
      backgroundColor: T.accent,
    },

    // Text column inside a group option row.
    groupOptionTextWrap: {
      flex: 1,
      minWidth: 0,
    },

    // Top title + pill row inside `groupOptionTextWrap`.
    groupOptionTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },

    // Bold 14px group name text.
    groupOptionName: {
      color: T.text,
      flex: 1,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Secondary 12px currency/leverage description under `groupOptionName`.
    groupOptionDescription: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      marginTop: 3,
    },

    // Small pill badge marking the currently active group.
    groupSelectedPill: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 10,
      backgroundColor: isDark ? raisedSurface : 'rgba(37,99,235,0.12)',
    },

    // Uppercase 10px accent label inside `groupSelectedPill`.
    groupSelectedPillText: {
      color: T.accent,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },

    // Indented bottom hairline divider between group option rows.
    groupOptionDivider: {
      position: 'absolute',
      left: 46,
      right: 0,
      bottom: 0,
      height: 1,
      backgroundColor: isDark ? divider : 'rgba(15,23,42,0.07)',
    },

    // Uppercase 11px section heading style for grouped form cards.
    formSectionTitle: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
      marginTop: 14,
      marginBottom: 8,
      paddingHorizontal: 2,
    },

    // Rounded bordered surface block for grouped form sections.
    formSectionBlock: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: surface,
      overflow: 'hidden',
      marginBottom: 4,
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0 : 0.04,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 6 },
      elevation: isDark ? 0 : 1,
    },

    // Bottom margin separating each labeled form field row.
    inputRow: {
      marginBottom: 11,
    },

    // Fixed 22px centered slot for leading Ionicons inside `inputShell`.
    inputRowIcon: {
      width: 22,
      textAlign: 'center',
    },

    // Semi-bold 14px field label placed above each `inputShell`.
    inputLabel: {
      color: heroTitleColor,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 6,
      letterSpacing: 0,
    },

    // Muted "(optional)" inline suffix inside `inputLabel`.
    inputOptionalLabel: {
      color: secondaryText,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Rounded 48px-tall bordered box wrapping each field's icon, control/input, and trailing icon.
    inputShell: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: surface,
    },

    // Subtle opacity dim when a pressable `inputShell` or `phoneCodeButton` is touched.
    inputShellPressed: {
      opacity: 0.86,
    },

    // Compact rounded pill button displaying the active phone dial code (e.g. "+1") and chevron.
    phoneCodeButton: {
      minWidth: 54,
      minHeight: 36,
      paddingVertical: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      paddingHorizontal: 5,
      borderRadius: 7,
      backgroundColor: raisedSurface,
    },

    // Semi-bold 14px dial-code label inside `phoneCodeButton`.
    phoneCodeText: {
      color: fieldText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      includeFontPadding: false,
    },

    // 1px vertical separator line between `phoneCodeButton` and the phone number TextInput.
    phoneCodeDivider: {
      width: 1,
      height: 28,
      backgroundColor: border,
    },

    // Font-scale-aware borderless TextInput stretching to fill remaining space inside `inputShell`.
    input: {
      flex: 1,
      minWidth: 0,
      color: fieldText,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.regular,
      padding: 0,
      paddingHorizontal: 0,
      margin: 0,
      height: Math.max(44, Math.ceil(22 * fontScale + 16)),
      minHeight: 44,
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
      borderRadius: 0,
      shadowOpacity: 0,
      elevation: 0,
      textAlignVertical: 'center',
      includeFontPadding: false,
    },

    // Right-aligned read-only text value style.
    readonlyValue: {
      flex: 1,
      color: fieldText,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'right',
      includeFontPadding: false,
    },

    // Indented 1px horizontal divider line for stacked list-style inputs.
    fieldDivider: {
      height: 1,
      marginLeft: 62,
      backgroundColor: border,
    },

    // 30x30 circular touch target for the Master Password show/hide eye button.
    eyeIconBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },

    // Horizontal 4-segment bar container under Master Password showing password strength visually.
    passwordStrengthRow: {
      flexDirection: 'row',
      gap: 4,
      width: 168,
      marginTop: 10,
      marginBottom: 5,
    },

    // Individual 4px-tall rounded bar segment inside `passwordStrengthRow`.
    passwordStrengthBar: {
      flex: 1,
      height: 4,
      borderRadius: 2,
      backgroundColor: isDark ? divider : 'rgba(100,116,139,0.42)',
    },

    // 12px caption below the strength bars ("Password strength: Strong/Medium/Weak").
    passwordStrengthText: {
      color: mutedText,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Responsive 2-column row for Currency and Leverage (switches to 1 column on narrow screens or high fontScale).
    twoColumnRow: {
      flexDirection: singleColumn ? 'column' : 'row',
      gap: 8,
      alignItems: 'flex-start',
      marginBottom: 11,
    },

    // Equal-width cell inside `twoColumnRow`.
    twoColumnCell: {
      flex: singleColumn ? undefined : 1,
      alignSelf: 'stretch',
      minWidth: 0,
    },

    // 14px text value displayed inside read-only or picker-style `inputShell` boxes (Currency, Leverage, Origin, Group).
    selectValue: {
      flex: 1,
      color: fieldText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      includeFontPadding: false,
    },

    // Vertical text wrapper for multi-line origin broker displays.
    originBrokerValueStack: {
      flex: 1,
      minWidth: 0,
    },

    // Primary 14px semi-bold line inside `originBrokerValueStack`.
    originBrokerPrimaryValue: {
      color: fieldText,
      fontSize: FONT_SIZE.base,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.medium,
      includeFontPadding: false,
    },

    // Secondary 12px muted line inside `originBrokerValueStack`.
    originBrokerSecondaryValue: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.regular,
      includeFontPadding: false,
      marginTop: 2,
    },

    // Bordered card row style for displaying the demo account type header.
    demoTypeRow: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 14,
      marginBottom: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: border,
      backgroundColor: surface,
    },

    // Bold 16px title text inside `demoTypeRow`.
    demoTypeText: {
      flex: 1,
      color: fieldText,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
    },

    // Horizontal row aligning the Terms & Privacy checkbox square beside the legal consent text.
    termsRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      marginTop: 2,
      marginBottom: 14,
    },

    // 22x22 rounded square checkbox outline tinted with `primaryBlue`.
    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 5,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: primaryBlue,
      backgroundColor: actionTintBg,
    },

    // Solid blue background fill applied to `checkbox` when `termsAccepted` is true.
    checkboxChecked: {
      backgroundColor: primaryBlue,
    },

    // 14px wrapping consent copy beside the checkbox.
    termsText: {
      flex: 1,
      color: secondaryText,
      fontSize: FONT_SIZE.base,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Highlighted semi-bold blue text for tappable "Terms and Conditions" and "Privacy Policy" links.
    linkText: {
      color: primaryBlue,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Outer shadow-casting button container for "Register a demo account".
    registerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: primaryBlue,
      minHeight: 54,
      borderRadius: 8,
      marginTop: 0,
      overflow: 'hidden',
      shadowColor: primaryBlue,
      shadowOpacity: 0.28,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 8 },
      elevation: 6,
    },

    // Full-bleed inner `LinearGradient` layout centering the spinner or button label.
    registerGradient: {
      flex: 1,
      minHeight: 54,
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },

    // Tactile press feedback (85% opacity + slight 0.98 scale-down) when tapping the enabled Register button.
    registerBtnPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.98 }],
    },

    // Muted 55% opacity with shadow removed while `isRegisterButtonDisabled` is true.
    registerBtnDisabled: {
      opacity: 0.55,
      shadowOpacity: 0,
      elevation: 0,
    },

    // Crisp white 16px semi-bold label inside `registerGradient`.
    registerBtnText: {
      flexShrink: 1,
      textAlign: 'center',
      color: '#ffffff',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    /* Login Link */
    // Centered bottom row reserved for a secondary "Already have an account? Sign in" link.
    loginPromptContainer: {
      flexDirection: 'row',
      justifyContent: 'center',
      marginTop: 24,
    },

    // Muted 14px prompt text inside `loginPromptContainer`.
    loginPromptText: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
    },

    // Accent 14px semi-bold link text inside `loginPromptContainer`.
    loginLinkText: {
      color: T.accent,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
  });
}

// Export the default "/register" route component, which opens the unified AuthEntryScreen in "demo" mode.
export default function SharedAuthenticationEntry() { return <AuthEntryScreen form="demo" />; }

