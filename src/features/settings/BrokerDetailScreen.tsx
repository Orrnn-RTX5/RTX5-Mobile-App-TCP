// =============================================================================
// FILE: src/features/settings/BrokerDetailScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// This is the Broker Detail screen shown right after a user picks a broker from
// the Brokers list. From here the user can open a new demo account, see real-
// account onboarding info, switch to a different server via a searchable sheet,
// or log into an existing trading account with their Login ID and Password.
//
// HOW IT WORKS:
// 1. BrokerDetailScreen (the outer route wrapper) handles focus, Android back
//    presses, and removing the instant launch cover once the screen is ready.
// 2. While the screen mounts on its first frame, it shows the fast preview
//    (BrokerDetailLaunchShell) if the root cover is not already visible.
// 3. BrokerDetailInteractiveContent renders the live login form, loads saved
//    credentials from secure storage, validates the chosen server endpoints,
//    sends the login request, commits the authenticated broker session, and
//    navigates to the Quotes tab while finishing profile/cache work afterward.
//
// WORDS USED:
// - Deferred route mount: Waiting 1 animation frame before building a heavy
//   form so the navigation transition stays smooth.
// - Session commit / provenance: Saving the newly logged-in broker session and
//   tokens under a unique ownership token so an aborted or outdated login can
//   never overwrite a newer active session.
// - Sign-up gate: Public broker flags deciding if Demo/Real registration rows
//   should be shown or hidden.
// - Investor session: A read-only trading account login that can view prices
//   and history but cannot place or modify trades.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Settings Feature UI: BrokerDetailScreen
 *
 * Shown after a user selects a broker on the BrokersScreen. Mirrors the MT5
 * broker detail layout: lets the user open a demo account, open a real account
 * (disabled when the active session is already a real account), or sign into
 * an existing account on the selected broker. The "Server" field is
 * pre-populated from the broker the user just picked.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { Screen } from '../../ui/components/Screen';
import { useDeferredRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { useTheme } from '../../ui/theme/useTheme';
import { useAutofillHighlightReset } from '../auth/autofillHighlightReset';
import { InvestorReadOnlyLoginModal, useInvestorReadOnlyLoginConfirm } from '../auth/InvestorReadOnlyLoginModal';
import type { ThemeColors } from '../../ui/theme/glass';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { useUIState, type ActionSheetConfig } from '../../state/uiState';
import { useTranslation } from '../../i18n/useTranslation';
import {
  useSavedAccounts,
  setSavedAccountPassword,
  getSavedAccountPassword,
  removeSavedAccountPassword,
  resolveSavedCredentialsForBroker,
} from '../../state/savedAccounts';
import {
  clearSavedLoginPassword,
  saveSavedLoginCredentials,
} from '../../state/savedLoginCredentials';
import { registerPendingPostAuthCredentialWork } from '../../state/postAuthCredentialFlush';
import { isLoginRequestAbortedError, loginAPI } from '../../api/auth';

import { getBrokerConfig, getBrokerDirectoryForBroker, switchTcpBroker, type BrokerServer } from '../../api/broker';
import { getPublicBrokerContext, type PublicBrokerContext } from '../../state/publicBrokerContext';
import { clearLegacyAuthSessionCredentials } from '../../state/brokerSessionStorage';
import {
  isBrokerServerUrlForApiBase,
  normalizeBrokerServerUrl,
  resolveBrokerEndpointSet,
  type ValidatedBrokerEndpointSet,
} from '../../api/brokerRouting';
import { getBrokerConfigQueryKey, useBrokerServers } from '../../query/broker';
import {
  invalidateSessionQueryRoots,
} from '../../query/authenticatedQueryScope';
import {
  buildAccountEnvironmentKey,
  mergeAccountEnvironment,
  readRawAccountGroup,
  resolveAccountEnvironment,
  type AccountEnvironmentState,
} from '../../domain/accountType';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../utils/navigation';
import { ActionSheet } from '../../ui/components/ActionSheet';
import {
  setSecureItemAsync,
  getSecureItemAsync,
} from '../../utils/secureStorage';
import { recordAccountJournalEvent } from '../../state/terminalJournalState';
import { runImmediateAction } from '../../utils/actionLatency';
import { BrokerDetailLaunchShell } from './BrokerDetailLaunchShell';
import {
  brokerDetailLaunchController,
  hideBrokerDetailLaunch,
  normalizeBrokerDetailLaunchSelection,
  scheduleBrokerDetailLaunchCoverRemoval,
} from './brokerDetailLaunchController';
import { showBrokersReturnLaunch } from './brokersLaunchController';
import { redactSensitiveString } from '../../api/authRedaction';
import { ORRNN_DEMO_PUBLIC_BROKER_ID } from '../../api/orrnnDemoPublicMarket';
import {
  scheduleRegisterLaunchNavigation,
  showRegisterLaunch,
} from './registerLaunchController';
import {
  authorizeBrokerSessionCommit,
  cancelBrokerSessionCommitAuthorization,
  commitBrokerSession,
  isStaleBrokerSessionCommitError,
  type BrokerSessionCommitAuthorization,
} from '../../services/brokerSessionCoordinator';
import { refreshActiveAccountEnvironment } from '../../services/accountEnvironmentSession';
import { resolveSettingsAccountEnvironment } from './SettingsScreen/accountEnvironmentBadge';
import {
  isSameBrokerId,
  readLoginAccountLogin,
  resolveLoginExpiresAtIso,
  resolveLoginServerName,
} from '../../api/authSession';
import { enrichSignedInAccountProfile } from '../../api/authSessionProfile';
import { isInvestorReadOnlySession } from '../../api/investorSession';
import { useBrokerSignUpGate } from './BrokerDetailScreenRegistrationGate';
import {
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
} from '../../state/activeBrokerSession';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Primary button color.
const primaryBlue = '#2563EB';

const BrokerSummaryCard = memo(function BrokerSummaryCard({
  selectedBrokerLogoUrl,
  brokerInitials,
  eyebrowLabel,
  selectedBrokerDisplayName,
  styles,
}: {
  selectedBrokerLogoUrl: string;
  brokerInitials: string;
  eyebrowLabel: string;
  selectedBrokerDisplayName: string;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.brokerSummaryCard}>
      <View style={styles.brokerSummaryTop}>
        <View style={[styles.brokerLogoMark, selectedBrokerLogoUrl ? styles.brokerLogoMarkTransparent : null]}>
          {selectedBrokerLogoUrl ? (
            <Image
              key={selectedBrokerLogoUrl}
              source={{ uri: selectedBrokerLogoUrl }}
              style={styles.brokerLogoImage}
              resizeMode="contain"
              resizeMethod={Platform.OS === 'android' ? 'resize' : undefined}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <Text style={styles.brokerLogoText}>{brokerInitials}</Text>
          )}
        </View>
        <View style={styles.brokerSummaryBody}>
          <View style={styles.brokerKickerRow}>
            <Text style={styles.brokerEyebrow}>{eyebrowLabel}</Text>
          </View>
          <Text style={styles.brokerName} numberOfLines={1}>{selectedBrokerDisplayName}</Text>
        </View>
      </View>
    </View>
  );
});

// Runs non-urgent work (saving credentials, refreshing caches) right after the
// next visual frame so navigating to Quotes after login is not delayed.
const scheduleBrokerDetailPostLoginWork = (task: () => void) => {
  const runAfterFrame = () => {
    setTimeout(task, 0);
  };

  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(runAfterFrame);
    return;
  }

  setTimeout(task, 0);
};

// Dismisses the on-screen keyboard on the next animation frame so tapping Login
// does not stutter while starting the login request.
const scheduleBrokerDetailKeyboardDismiss = () => {
  const dismissKeyboard = () => Keyboard.dismiss();

  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(dismissKeyboard);
    return;
  }

  setTimeout(dismissKeyboard, 0);
};

// One selectable broker/server item shown in the "Choose server" bottom sheet.
type ServerOption = {
  label: string;
  brokerId: string;
  brokerName: string;
  brokerSymbol: string;
  serverUrl: string;
  logoUrl: string;
  endpoints: ValidatedBrokerEndpointSet | null;
};

// URL query parameters passed into /settings/broker-detail when navigating here.
type BrokerDetailRouteParams = {
  brokerId?: string;
  brokerName?: string;
  brokerServer?: string;
  brokerServerUrl?: string;
  brokerLogoUrl?: string;
  brokerDomain?: string;
};

const RESERVED_BROKER_IDS = new Set(['qr', 'custom']);

// Builds a case-insensitive deduplication key for a server option.
const normalizeOptionKey = (option: ServerOption) => (
  [
    option.brokerId.trim().toLowerCase(),
    option.label.trim().toLowerCase(),
    option.serverUrl.trim().toLowerCase(),
  ].join('|')
);

// Checks whether two server selections refer to the exact same broker ID and server URL.
const isExactBrokerServerSelection = (
  left: Pick<ServerOption, 'brokerId' | 'serverUrl'>,
  right: Pick<ServerOption, 'brokerId' | 'serverUrl'>,
) => {
  const leftBrokerId = left.brokerId.trim().toLowerCase();
  const rightBrokerId = right.brokerId.trim().toLowerCase();
  const leftServerUrl = normalizeBrokerServerUrl(left.serverUrl);
  const rightServerUrl = normalizeBrokerServerUrl(right.serverUrl);

  return Boolean(
    leftBrokerId
    && rightBrokerId
    && leftServerUrl
    && rightServerUrl
    && leftBrokerId === rightBrokerId
    && leftServerUrl === rightServerUrl
  );
};

// Formats a broker's symbol/ID and name into a single clean label without duplication.
const formatBrokerOptionName = (brokerSymbol: string, brokerName: string) => {
  const symbol = brokerSymbol.trim();
  const name = brokerName.trim();
  if (!symbol) return name;
  if (!name) return symbol;

  return name.toLowerCase().includes(symbol.toLowerCase()) ? name : `${symbol} ${name}`;
};

// Strips raw IP addresses or host:port suffixes from server labels so users see
// a readable server name instead of raw network addresses.
const sanitizeBrokerServerLabel = (rawServer: string, fallbackName: string) => {
  const cleaned = String(rawServer || '')
    .replace(/\s*\((?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\)\s*/g, '')
    .replace(/\s*\([^)]*:\d+\)\s*/g, '')
    .trim();

  if (
    !cleaned
    || /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(cleaned)
    || /^[a-z0-9.-]+\.[a-z]{2,}:\d+$/i.test(cleaned)
  ) {
    return fallbackName;
  }

  return cleaned;
};

// Converts a raw API BrokerServer record into a validated ServerOption,
// returning null if the server is disabled or missing valid routing endpoints.
const buildServerOptionFromBrokerServer = (broker: BrokerServer): ServerOption | null => {
  if (broker.enabled === false) {
    return null;
  }

  const brokerId = String(broker.broker_id ?? '').trim();
  const brokerName = String(broker.broker_name ?? '').trim() || brokerId;
  const serverLabel = sanitizeBrokerServerLabel(String(broker.server ?? '').trim(), brokerName) || brokerName;
  const resolution = resolveBrokerEndpointSet(broker);
  if (!resolution.ok) return null;
  const exactServerUrl = normalizeBrokerServerUrl(broker.server_url);

  if (
    !brokerId
    || !serverLabel
    || !exactServerUrl
    || !isBrokerServerUrlForApiBase(exactServerUrl, resolution.endpoints.apiBase)
  ) {
    return null;
  }

  return {
    label: serverLabel,
    brokerId,
    brokerName,
    brokerSymbol: brokerId,
    serverUrl: exactServerUrl,
    logoUrl: String(broker.logo_url ?? '').trim(),
    endpoints: resolution.endpoints,
  };
};

// Outer route component for /settings/broker-detail. Manages focus, back presses,
// and seamless handoff from the launch cover to the interactive login screen.
export function BrokerDetailScreen() {
  // Read route parameters, focus status, and defer mounting the full interactive form by 1 frame.
  const router = useRouter();
  const params = useLocalSearchParams<BrokerDetailRouteParams>();
  const isScreenFocused = useIsFocused();
  const contentReady = useDeferredRouteContentReady(0, isScreenFocused);

  // Normalize the broker selection passed via route query params into a frozen object.
  const selection = useMemo(() => normalizeBrokerDetailLaunchSelection({
    brokerId: params.brokerId,
    brokerName: params.brokerName,
    brokerServer: params.brokerServer,
    brokerServerUrl: params.brokerServerUrl,
    brokerLogoUrl: params.brokerLogoUrl,
    brokerDomain: params.brokerDomain,
  }), [
    params.brokerDomain,
    params.brokerId,
    params.brokerLogoUrl,
    params.brokerName,
    params.brokerServer,
    params.brokerServerUrl,
  ]);

  // Shows the Brokers return cover immediately, hides any active detail cover, and pops back on the next frame.
  const handleBack = useCallback(() => {
    showBrokersReturnLaunch();
    if (brokerDetailLaunchController.isVisible()) {
      hideBrokerDetailLaunch();
    }

    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(router, '/settings/brokers');
    });
  }, [router]);

  // Reveals the instant Demo Account cover and navigates to the registration screen.
  const handleOpenDemo = useCallback(() => {
    runImmediateAction('brokerDetail.openDemo', () => {
      const registerRevision = showRegisterLaunch(selection);
      scheduleRegisterLaunchNavigation(registerRevision, () => {
        router.push({
          pathname: '/register-entry',
          params: {
            origin: 'broker-detail',
            registerLaunchRevision: String(registerRevision),
          },
        });
      });
    });
  }, [router, selection]);

  // Contract v3: no demo sign-up entry when the broker disables it.
  const launchSignUpGate = useBrokerSignUpGate(selection.brokerServerUrl);

  // Once the full interactive screen is focused and ready, schedule removal of the root launch cover.
  useLayoutEffect(() => {
    if (!isScreenFocused || !contentReady) return;

    const launchRevision = brokerDetailLaunchController.getSnapshot().revision;
    scheduleBrokerDetailLaunchCoverRemoval(launchRevision);
  }, [contentReady, isScreenFocused]);

  // Ensure blur/unmount cleans up only the launch cover revision owned by this focus session.
  useEffect(() => {
    if (!isScreenFocused) return undefined;

    // This focus owns only the revision that existed when it became active.
    // Its delayed blur cleanup must never hide a newer cover created by Demo
    // Account Back while React is still flushing the older focus transition.
    const ownedLaunchRevision = brokerDetailLaunchController.getSnapshot().revision;

    return () => {
      hideBrokerDetailLaunch(ownedLaunchRevision);
    };
  }, [isScreenFocused]);

  // Intercept Android hardware Back presses while this screen is focused so we use our smooth return handoff.
  useEffect(() => {
    if (!isScreenFocused) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });

    return () => subscription.remove();
  }, [handleBack, isScreenFocused]);

  // Root-stack routes remain mounted underneath newer screens. Keep only this
  // route wrapper alive while blurred so the login form does not stay in the
  // native hierarchy or participate in unrelated live renders.
  if (!isScreenFocused) {
    return null;
  }

  if (!contentReady) {
    // On the first frame before interactive content mounts, reuse the lightweight preview shell if needed.
    if (brokerDetailLaunchController.isVisible()) {
      return null;
    }

    return (
      <BrokerDetailLaunchShell
        selection={selection}
        onBack={handleBack}
        onOpenDemo={launchSignUpGate.demo ? handleOpenDemo : undefined}
        showDemoSignUp={launchSignUpGate.demo}
        showRealSignUp={launchSignUpGate.real}
        backLatencyLabel="brokerDetail.initial.back"
      />
    );
  }

  return <BrokerDetailInteractiveContent onBack={handleBack} selection={selection} />;
}

/** Displays the full interactive account and login controls after first paint. */
function BrokerDetailInteractiveContent({
  onBack,
  selection,
}: {
  onBack: () => void;
  selection: ReturnType<typeof normalizeBrokerDetailLaunchSelection>;
}) {
  // Navigation, theme, localization, safe-area insets, and global store hooks.
  const router = useRouter();
  const isScreenFocused = useIsFocused();
  const params = useLocalSearchParams<BrokerDetailRouteParams>();
  const T = useTheme();
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(
    () => makeStyles(T, isDark, insets.top, insets.left, insets.right),
    [T, isDark, insets.top, insets.left, insets.right],
  );

  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const activeAccountType = useUserPreferences((s) => s.accountType);
  const activeAccountEnvironmentSource = useUserPreferences((s) => s.accountEnvironmentSource);
  const upsertSavedAccount = useSavedAccounts((s) => s.upsertAccount);
  const savedAccountsHydrated = useSavedAccounts((s) => s.hasHydrated);
  const queryClient = useQueryClient();
  const showBrokerDetailActionSheet = useUIState((s) => s.showBrokerDetailActionSheet);
  const actionSheet = useUIState((s) => s.scopedActionSheets.settingsBrokerDetail);
  const hideBrokerDetailActionSheet = useUIState((s) => s.hideBrokerDetailActionSheet);
  const { data: brokerServers } = useBrokerServers(isScreenFocused);

  // Real-account option is disabled only when verified backend evidence proves
  // the active session is a real account (never on weak initial-fallback guesses).
  const hasActiveRealAccount =
    isLoggedIn &&
    resolveSettingsAccountEnvironment(undefined, {
      accountType: activeAccountType,
      source: activeAccountEnvironmentSource,
    }) === 'real';

  // Extract initial broker display values from navigation params.
  const brokerName = params.brokerName ? String(params.brokerName) : t('Broker');
  const brokerIdSlug = params.brokerId ? String(params.brokerId) : '';
  const initialServer = params.brokerServer
    ? sanitizeBrokerServerLabel(String(params.brokerServer), brokerName)
    : brokerName;

  const initialServerUrl = normalizeBrokerServerUrl(
    params.brokerServerUrl ? String(params.brokerServerUrl) : '',
  );

  const initialLogoUrl = params.brokerLogoUrl ? String(params.brokerLogoUrl) : '';

  // The broker_id must come from the validated directory selection. A display
  // label is never promoted into an authenticated broker identity.
  const apiBrokerId = brokerIdSlug && !RESERVED_BROKER_IDS.has(brokerIdSlug)
    ? brokerIdSlug
    : '';

  // Display-only placeholder option built from route params until directory endpoints load.
  const initialServerOption = useMemo<ServerOption>(() => ({
    label: initialServer,
    brokerId: apiBrokerId,
    brokerName,
    brokerSymbol: apiBrokerId,
    serverUrl: initialServerUrl,
    logoUrl: initialLogoUrl,
    endpoints: null,
  }), [apiBrokerId, brokerName, initialLogoUrl, initialServer, initialServerUrl]);

  // Build deduplicated list of validated broker servers for the "Choose server" bottom sheet.
  const serverOptions = useMemo<ServerOption[]>(() => {
    const seen = new Set<string>();
    const out: ServerOption[] = [];

    const pushOption = (option: ServerOption | null) => {
      if (!option) return;
      const key = normalizeOptionKey(option);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(option);
    };

    // The Server field doubles as a broker/server switcher: it lists the FULL
    // validated directory so the user can retarget the login form without
    // navigating back to the Brokers screen. Every option carries its own
    // directory-validated endpoints; the launch broker's entries sort first.
    const directoryOptions = (brokerServers ?? [])
      .map(buildServerOptionFromBrokerServer)
      .filter((option): option is ServerOption => option !== null)
      .sort((a, b) => (
        Number(isExactBrokerServerSelection(b, initialServerOption))
        - Number(isExactBrokerServerSelection(a, initialServerOption)) ||
        a.brokerName.localeCompare(b.brokerName) ||
        a.label.localeCompare(b.label) ||
        a.brokerId.localeCompare(b.brokerId)
      ));

    for (const option of directoryOptions) {
      pushOption(option);
    }

    // Route params remain display-only. They can render while discovery is in
    // flight (or when the directory no longer lists the launch broker), but
    // never gain authenticated routing authority.
    const hasInitialOption = out.some((option) => (
      isExactBrokerServerSelection(option, initialServerOption)
    ));

    if (!hasInitialOption && (initialServerOption.label || initialServerOption.brokerId)) {
      pushOption(initialServerOption);
    }

    return out;
  }, [brokerServers, initialServerOption]);

  // Controlled form inputs and currently selected server option.
  const [loginValue, setLoginValue] = useState('');
  const [passwordValue, setPasswordValue] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savePassword, setSavePassword] = useState(true);
  const investorLoginConfirm = useInvestorReadOnlyLoginConfirm();
  const [selectedServer, setSelectedServer] = useState<ServerOption>(() => (
    serverOptions.find((option) => (
      option.endpoints !== null
      && isExactBrokerServerSelection(option, initialServerOption)
    )) ?? initialServerOption
  ));

  // Derive display labels and 2-letter fallback initials for whichever broker/server is selected.
  const selectedBrokerName = selectedServer.brokerName || brokerName;
  const selectedBrokerSymbol = selectedServer.brokerSymbol || selectedServer.brokerId || apiBrokerId;
  const selectedBrokerDisplayName = formatBrokerOptionName(selectedBrokerSymbol, selectedBrokerName) || t('Broker');
  const selectedBrokerLogoUrl = selectedServer.logoUrl || initialLogoUrl;
  const brokerInitials = useMemo(() => {
    const words = selectedBrokerDisplayName
      .replace(/\([^)]*\)/g, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const initials = words.slice(0, 2).map((word) => word.charAt(0)).join('').toUpperCase();
    return initials || 'BR';
  }, [selectedBrokerDisplayName]);

  // Contract v3: sign-up follows the broker's public /broker/config flags.
  const signUpGate = useBrokerSignUpGate(selectedServer.serverUrl);
  const showDemoSignUp = signUpGate.demo;
  const showRealSignUp = signUpGate.real;

  // Loading indicator, result/error dialog state, forgot-password popup, and in-flight abort refs.
  const [isLoading, setIsLoading] = useState(false);
  const [modalState, setModalState] = useState<{
    visible: boolean;
    type: 'success' | 'error';
    title: string;
    message: string;
  }>({ visible: false, type: 'success', title: '', message: '' });

  const [forgotPasswordVisible, setForgotPasswordVisible] = useState(false);
  const requestInFlightRef = useRef(false);
  const brokerLoginMountedRef = useRef(true);
  const activeBrokerLoginAttemptRef = useRef<{
    authorization: BrokerSessionCommitAuthorization;
    controller: AbortController;
  } | null>(null);

  const scrollRef = useRef<ScrollView>(null);
  const loginInputRef = useRef<TextInput>(null);
  const passwordInputRef = useRef<TextInput>(null);
  const focusScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loginInputFocusedRef = useRef(false);
  const autofillReset = useAutofillHighlightReset<'login' | 'password'>({
    fields: ['login', 'password'],
    values: { login: loginValue, password: passwordValue },
    disabled: isLoading || Platform.OS === 'web',
    enableEmptyShield: Platform.OS === 'android',
    blurField: (field) => {
      (field === 'password' ? passwordInputRef : loginInputRef).current?.blur();
    },
  });

  // Abort any running login request and revoke its session commit token if this screen unmounts.
  useEffect(() => {
    brokerLoginMountedRef.current = true;

    return () => {
      brokerLoginMountedRef.current = false;
      const activeAttempt = activeBrokerLoginAttemptRef.current;
      activeAttempt?.controller.abort();
      cancelBrokerSessionCommitAuthorization(activeAttempt?.authorization);
      activeBrokerLoginAttemptRef.current = null;
    };
  }, []);

  // Also abort an in-flight login if the user leaves this screen before authentication finishes.
  useEffect(() => {
    if (isScreenFocused) return;
    const activeAttempt = activeBrokerLoginAttemptRef.current;
    activeAttempt?.controller.abort();
    cancelBrokerSessionCommitAuthorization(activeAttempt?.authorization);
    activeBrokerLoginAttemptRef.current = null;
    requestInFlightRef.current = false;
  }, [isScreenFocused]);

  // Scrolls the form to the bottom on Android so the Login button remains visible above the keyboard.
  const scrollLoginActionsAboveKeyboard = useCallback((delayMs = 220) => {
    // iOS ScrollView keyboard insets already move only the focused field into
    // view. A second forced scroll sends this long form to its maximum offset.
    if (Platform.OS === 'ios') {
      return;
    }

    if (focusScrollTimerRef.current) {
      clearTimeout(focusScrollTimerRef.current);
    }

    focusScrollTimerRef.current = setTimeout(() => {
      // The login card can be taller than the keyboard-resized viewport on a
      // compact phone. Target its actual bottom so the Login action clears the
      // keyboard instead of merely aligning the card's top edge.
      scrollRef.current?.scrollToEnd({ animated: true });
    }, delayMs);
  }, []);

  /**
   * Callback fired when a text input receives focus, used to trigger keyboard avoidance or UI scrolling.
   */
  const handleLoginInputFocus = useCallback(() => {
    loginInputFocusedRef.current = true;
    scrollLoginActionsAboveKeyboard();
    autofillReset.handleFieldFocus('login');
  }, [scrollLoginActionsAboveKeyboard, autofillReset.handleFieldFocus]);

  /**
   * Callback fired when a text input loses focus.
   */
  const handleLoginInputBlur = useCallback(() => {
    loginInputFocusedRef.current = false;
    autofillReset.handleFieldBlur('login');
  }, [autofillReset.handleFieldBlur]);

  const handlePasswordInputFocus = useCallback(() => {
    loginInputFocusedRef.current = true;
    scrollLoginActionsAboveKeyboard();
    autofillReset.handleFieldFocus('password');
  }, [scrollLoginActionsAboveKeyboard, autofillReset.handleFieldFocus]);

  const handlePasswordInputBlur = useCallback(() => {
    loginInputFocusedRef.current = false;
    autofillReset.handleFieldBlur('password');
  }, [autofillReset.handleFieldBlur]);

  // Re-runs the Android scroll adjustment once the viewport finishes shrinking for the keyboard.
  const handleLoginScrollLayout = useCallback(() => {
    if (loginInputFocusedRef.current) {
      // Android adjustResize changes this viewport. Re-run against its final
      // measured height instead of relying on a phone-specific Y position.
      scrollLoginActionsAboveKeyboard(0);
    }
  }, [scrollLoginActionsAboveKeyboard]);

  // Listen to Android keyboard open/close events to keep the Login button scrolled into view.
  useEffect(() => {
    // Native iOS keyboard insets own focus positioning for this ScrollView.
    // Keep the existing manual retry only for Android's resized viewport.
    if (Platform.OS === 'ios') {
      return undefined;
    }

    const showSubscription = Keyboard.addListener(
      'keyboardDidShow',
      () => {
        if (loginInputFocusedRef.current) {
          scrollLoginActionsAboveKeyboard(40);
        }
      },
    );

    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      loginInputFocusedRef.current = false;
    });

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
      if (focusScrollTimerRef.current) {
        clearTimeout(focusScrollTimerRef.current);
      }
    };
  }, [scrollLoginActionsAboveKeyboard]);

  // Upgrade the display-only route option to the validated directory entry once brokerServers loads.
  useEffect(() => {
    setSelectedServer((current) => {
      const matchingOption = serverOptions.find((option) => (
        option.endpoints !== null
        && isExactBrokerServerSelection(option, current)
      ));

      return matchingOption ?? current;
    });
  }, [serverOptions]);

  // Pre-warm the local Binary TCP bridge for the selected broker while the user enters
  // credentials so pressing Login skips the cold TCP switch and tunnel redial wait.
  useEffect(() => {
    const brokerId = selectedServer.brokerId.trim();
    const tcpAddr = selectedServer.endpoints?.tcpAddr;
    if (!brokerId && !tcpAddr) return;
    void switchTcpBroker({
      brokerId,
      name: selectedServer.brokerName || selectedServer.label,
      tcpAddr,
    });
  }, [selectedServer.brokerId, selectedServer.brokerName, selectedServer.label, selectedServer.endpoints?.tcpAddr]);

  // Pre-scrub any retired legacy SecureStore keys while the login screen is open so iOS
  // Keychain does not serialize 7 redundant SecItemDelete XPC calls during login commit.
  useEffect(() => {
    void clearLegacyAuthSessionCredentials().catch(() => undefined);
  }, []);

  // Tracks manual user edits so saved-credential prefill never overwrites live typing.
  const userEditedLoginRef = useRef(false);
  const userEditedPasswordRef = useRef(false);
  const loginValueRef = useRef(loginValue);
  const passwordValueRef = useRef(passwordValue);
  loginValueRef.current = loginValue;
  passwordValueRef.current = passwordValue;

  // Lazy-load saved credentials matching the currently selected broker whenever this
  // screen focuses or switches brokers (never pasting a different broker's credentials).
  const activeSelectedBrokerId = selectedServer.brokerId.trim();
  useEffect(() => {
    if (!isScreenFocused || !activeSelectedBrokerId) return;
    let cancelled = false;
    void resolveSavedCredentialsForBroker(activeSelectedBrokerId).then((saved) => {
      if (cancelled || !saved) return;
      const currentLogin = loginValueRef.current.trim();
      const savedLoginTrimmed = saved.login.trim();
      if (!currentLogin && !userEditedLoginRef.current) {
        setLoginValue(saved.login);
      }
      const loginMatchesSaved = !currentLogin || currentLogin === savedLoginTrimmed;
      if (loginMatchesSaved && !passwordValueRef.current && !userEditedPasswordRef.current) {
        setPasswordValue(saved.password);
        setSavePassword(true);
      }
    }).catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isScreenFocused, activeSelectedBrokerId, savedAccountsHydrated]);

  // When the user types a saved Login ID on the selected broker, auto-fill its saved
  // password unless they have already manually typed a password for this login.
  useEffect(() => {
    if (!isScreenFocused || !activeSelectedBrokerId) return;
    const trimmedLogin = loginValue.trim();
    if (!trimmedLogin || userEditedPasswordRef.current) return;
    let cancelled = false;
    void getSavedAccountPassword(activeSelectedBrokerId, trimmedLogin).then((savedPass) => {
      if (cancelled || !savedPass || userEditedPasswordRef.current) return;
      if (loginValueRef.current.trim() !== trimmedLogin) return;
      if (passwordValueRef.current === savedPass) return;
      setPasswordValue(savedPass);
      setSavePassword(true);
    }).catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isScreenFocused, activeSelectedBrokerId, loginValue, savedAccountsHydrated]);

  // When the user retargets the login form via the Server dropdown, demo/real
  // registration must follow the newly selected broker — not the route params
  // this screen was originally opened with.
  const activeLaunchSelection = useMemo(() => {
    if (!selectedServer.endpoints) {
      return selection;
    }

    const sameBrokerAsRoute =
      selectedServer.brokerId.trim().toLowerCase() === selection.brokerId.trim().toLowerCase();

    return normalizeBrokerDetailLaunchSelection({
      brokerId: selectedServer.brokerId,
      brokerName: selectedServer.brokerName,
      brokerServer: selectedServer.label,
      brokerServerUrl: selectedServer.serverUrl,
      brokerLogoUrl: selectedServer.logoUrl,
      brokerDomain: sameBrokerAsRoute ? selection.brokerDomain : '',
    });
  }, [selectedServer, selection]);

  // Opens Demo Account registration immediately, or displays broker onboarding guidance for Real accounts.
  const navigateToRegister = useCallback((type: 'demo' | 'real') => {
    if (type === 'real') {
      // The real-account onboarding requires KYC/identity flows that are not
      // yet wired up in the app — keep the option present but route users to
      // support guidance instead of an unfinished form.
      Alert.alert(
        t('Open a real account'),
        t('For live trading, additional identification is required. Please contact your broker to begin onboarding.'),
      );

      return;
    }

    // Same class as Accounts "+" → Brokers: reveal retained Demo shell in this
    // press turn, then push the route after it has painted.
    runImmediateAction('brokerDetail.openDemo', () => {
      const registerRevision = showRegisterLaunch(activeLaunchSelection);
      scheduleRegisterLaunchNavigation(registerRevision, () => {
        router.push({
          pathname: '/register-entry',
          params: {
            origin: 'broker-detail',
            registerLaunchRevision: String(registerRevision),
          },
        });
      });
    });
  }, [activeLaunchSelection, router, t]);

  // Precompute normalized option keys and display labels once per directory update
  // so opening the server selector sheet never re-normalizes 100-300 entries per tap.
  const indexedServerOptions = useMemo(
    () =>
      serverOptions.map((opt) => ({
        opt,
        key: normalizeOptionKey(opt),
        displayLabel: formatBrokerOptionName(opt.brokerSymbol, opt.brokerName),
      })),
    [serverOptions],
  );
  const selectedServerKey = useMemo(() => normalizeOptionKey(selectedServer), [selectedServer]);
  const selectedServerBrokerIdLower = selectedServer.brokerId.trim().toLowerCase();

  const serverSheetActions = useMemo(
    () =>
      indexedServerOptions.map(({ opt, key, displayLabel }) => ({
        key,
        label: displayLabel,
        subtitle: opt.label,
        selected: key === selectedServerKey,
        onPress: () => {
          if (opt.brokerId.trim().toLowerCase() !== selectedServerBrokerIdLower) {
            userEditedLoginRef.current = false;
            userEditedPasswordRef.current = false;
            setLoginValue('');
            setPasswordValue('');
          }
          setSelectedServer(opt);
        },
      })),
    [indexedServerOptions, selectedServerBrokerIdLower, selectedServerKey],
  );

  // Pre-warm the searchable server sheet shortly after interactive mount so
  // Frame 0 of BrokerDetailScreen stays fast while tapping Server glides up
  // immediately without cold-mounting ActionSheet on the tap frame.
  const [serverSheetPrewarmed, setServerSheetPrewarmed] = useState(false);
  useEffect(() => {
    if (!isScreenFocused || serverOptions.length <= 1) {
      setServerSheetPrewarmed(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      setServerSheetPrewarmed(true);
    }, 160);
    return () => clearTimeout(timer);
  }, [isScreenFocused, serverOptions.length]);

  const prewarmedServerSheetConfig = useMemo<ActionSheetConfig>(
    () => ({
      title: t('Choose server'),
      presentation: 'mt5Plain',
      searchable: true,
      searchPlaceholder: t('Search brokers'),
      detent: 'large',
      deferOffscreenActions: true,
      maximumVisibleActionRows: 12,
      keepFullHeightOnKeyboard: true,
      instantOpen: true,
      entryMotion: 'mt5Slide',
      mt5SlideMotionProfile: 'fast',
      immediateHostHideOnClose: true,
      runActionAfterClose: false,
      androidKeyboardAvoidance: 'resize',
      actions: serverSheetActions,
    }),
    [serverSheetActions, t],
  );

  // Opens a searchable bottom sheet listing all validated broker servers so the user can switch servers.
  const openServerSelector = useCallback(() => {
    if (serverOptions.length <= 1) return;
    runImmediateAction('brokerDetail.serverSheet.open', () =>
      showBrokerDetailActionSheet({
        title: t('Choose server'),
        presentation: 'mt5Plain',
        searchable: true,
        searchPlaceholder: t('Search brokers'),
        detent: 'large',
        deferOffscreenActions: true,
        maximumVisibleActionRows: 12,
        keepFullHeightOnKeyboard: true,
        instantOpen: true,
        entryMotion: 'mt5Slide',
        mt5SlideMotionProfile: 'fast',
        immediateHostHideOnClose: true,
        runActionAfterClose: false,
        androidKeyboardAvoidance: 'resize',
        actions: serverSheetActions,
      }),
    );
  }, [serverOptions.length, serverSheetActions, showBrokerDetailActionSheet, t]);

  // Validates form inputs and broker endpoints, authenticates via loginAPI, commits the new broker session,
  // navigates to Quotes, and schedules deferred profile/saved-account persistence work.
  const submitLogin = async () => {
    if (requestInFlightRef.current) return;
    scheduleBrokerDetailKeyboardDismiss();

    // Step 1: Validate selected broker server, validated endpoint bundle, and non-empty credentials.
    const trimmedLogin = loginValue.trim();
    const trimmedPassword = passwordValue;
    const effectiveBrokerId = selectedServer.brokerId.trim();
    const effectiveServerUrl = normalizeBrokerServerUrl(selectedServer.serverUrl);
    const effectiveLogoUrl = selectedServer.logoUrl || initialLogoUrl;
    const selectedEndpoints = selectedServer.endpoints;

    if (!effectiveBrokerId) {
      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: t('Please choose a server'),
      });

      return;
    }

    if (
      !effectiveServerUrl
      || !selectedEndpoints
      || selectedEndpoints.brokerId.trim().toLowerCase() !== effectiveBrokerId.toLowerCase()
      || !isBrokerServerUrlForApiBase(effectiveServerUrl, selectedEndpoints.apiBase)
    ) {
      recordAccountJournalEvent('broker detail login blocked: broker server missing', {
        level: 'error',
        accountLogin: trimmedLogin,
      });

      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: t('Please select a broker from the list.'),
      });

      return;
    }

    if (!trimmedLogin || !trimmedPassword) {
      recordAccountJournalEvent('broker detail login blocked: login id or password missing', {
        level: 'error',
        accountLogin: trimmedLogin,
      });

      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: t('Please enter both Login ID and Password'),
      });

      return;
    }

    // Public Orrnn demo accounts strictly require a positive numeric login ID.
    const isOrrnnDemoLogin = effectiveBrokerId === ORRNN_DEMO_PUBLIC_BROKER_ID;
    const numericDemoLogin = isOrrnnDemoLogin ? Number(trimmedLogin) : null;
    if (
      isOrrnnDemoLogin &&
      (!Number.isSafeInteger(numericDemoLogin) || Number(numericDemoLogin) <= 0)
    ) {
      setModalState({
        visible: true,
        type: 'error',
        title: t('Error'),
        message: t('Please enter a valid numeric demo account login.'),
      });

      return;
    }

    // Step 2: Acquire single-flight lock, session commit authorization, and an abort controller.
    requestInFlightRef.current = true;
    setIsLoading(true);
    recordAccountJournalEvent(`broker detail login requested for broker ${effectiveBrokerId}`, {
      accountLogin: trimmedLogin,
    });

    const commitAuthorization = authorizeBrokerSessionCommit();
    const loginAbortController = new AbortController();
    activeBrokerLoginAttemptRef.current = {
      authorization: commitAuthorization,
      controller: loginAbortController,
    };

    let didStartSuccessNavigation = false;
    try {
      // Reuse the live verified PublicBrokerContext if it already matches the selected endpoints;
      // otherwise warm the directory lookup cache concurrently with loginAPI so commit skips a serial read.
      const currentPublicContext = getPublicBrokerContext();
      const matchingVerifiedContext: PublicBrokerContext | undefined =
        currentPublicContext
        && currentPublicContext.brokerId === selectedEndpoints.brokerId
        && currentPublicContext.configVersion === selectedEndpoints.configVersion
        && currentPublicContext.apiBase === selectedEndpoints.apiBase
        && currentPublicContext.feedWsBase === selectedEndpoints.feedWsBase
        && currentPublicContext.feedStatusUrl === selectedEndpoints.feedStatusUrl
        && (currentPublicContext.endpoints.tradeWsBase ?? '') === (selectedEndpoints.tradeWsBase ?? '')
        && currentPublicContext.endpoints.servicesDomain === selectedEndpoints.servicesDomain
          ? currentPublicContext
          : undefined;
      if (!matchingVerifiedContext) {
        void getBrokerDirectoryForBroker(selectedEndpoints.brokerId).catch(() => null);
      }

      // Step 3: Call loginAPI against the validated broker server URL.
      const response: any = await loginAPI(
        isOrrnnDemoLogin
          ? {
            login: Number(numericDemoLogin),
            password: trimmedPassword,
            broker_id: ORRNN_DEMO_PUBLIC_BROKER_ID,
          }
          : {
            username: trimmedLogin,
            password: trimmedPassword,

            // Exact directory broker_id: the server compares it case-sensitively.
            broker_id: selectedEndpoints.brokerId,
          },
        { serverUrl: effectiveServerUrl, signal: loginAbortController.signal },
      );

      // Step 4: Verify the response returned an access token and matches the broker we selected.
      const accessToken = response.access_token ?? response.token;
      const refreshToken = response.refresh_token ?? response.refreshToken ?? '';
      if (!accessToken) {
        throw new Error(t('Login server did not return an access token.'));
      }

      // Contract v3: account_login null means no trading account; stop here.
      const accountLogin = readLoginAccountLogin(response, trimmedLogin);

      // Placeholder until /account/{login} `name` arrives (contract v3).
      const accountName =
        response.account_name ??
        response.accountName ??
        response.name ??
        response.username ??
        'Trader';

      const expiresAtIso = resolveLoginExpiresAtIso(response);

      const responseBrokerId =
        response.broker_id || response.brokerId || selectedEndpoints.brokerId;
      if (!isSameBrokerId(responseBrokerId, selectedEndpoints.brokerId)) {
        throw new Error(t('Login response did not match the selected broker.'));
      }

      const canonicalBrokerId = selectedEndpoints.brokerId;

      // /broker/config server_name replaces this after login; until then the
      // directory broker name (server label) is shown.
      const effectiveServerName = resolveLoginServerName({
        brokerConfigServerName: response.server ?? response.broker_server ?? response.brokerServer,
        directoryBrokerName: selectedBrokerName || selectedServer.label,
        brokerId: canonicalBrokerId,
      });

      // Step 5: Determine Demo vs. Real account environment by merging response hints with any saved account record.
      const savedLogin = String(accountLogin);
      const accountEnvironmentEvidence = resolveAccountEnvironment(response, true);
      const resolvedAccountType = accountEnvironmentEvidence.accountType;
      const accountEnvironmentKey = buildAccountEnvironmentKey(
        selectedEndpoints.brokerId,
        savedLogin,
      );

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

      const initialAccountEnvironment = mergeAccountEnvironment(previousAccountEnvironment, {
        accountKey: accountEnvironmentKey,
        resolved: resolvedAccountType,
        source: accountEnvironmentEvidence.source,
        allowInitialFallback: true,
      })!;

      const accountType = initialAccountEnvironment.accountType;
      const accountEnvironmentSource = initialAccountEnvironment.accountEnvironmentSource;
      const responseAccountGroup = readRawAccountGroup(response);
      const isInvestorLogin = isInvestorReadOnlySession(response);

      if (isInvestorLogin) {
        const decision = await investorLoginConfirm.confirm(
          {
            accountLogin: savedLogin,
            brokerName: selectedBrokerName || effectiveServerName || canonicalBrokerId,
          },
          loginAbortController.signal,
        );
        if (
          loginAbortController.signal.aborted ||
          activeBrokerLoginAttemptRef.current?.authorization !== commitAuthorization
        ) {
          return;
        }
        if (decision !== 'confirm') {
          cancelBrokerSessionCommitAuthorization(commitAuthorization);
          setPasswordValue('');
          return;
        }
      }

      // Step 6: Atomically commit the authenticated session (tokens, endpoints, and read-only investor flag).
      const committedSession = await commitBrokerSession({
        ...(matchingVerifiedContext ? { verifiedContext: matchingVerifiedContext } : {}),
        session: {
          brokerId: selectedEndpoints.brokerId,
          accountLogin: savedLogin,
          apiBase: selectedEndpoints.apiBase,
          feedWsBase: selectedEndpoints.feedWsBase,
          tradeWsBase: selectedEndpoints.tradeWsBase,
          feedStatusUrl: selectedEndpoints.feedStatusUrl,
          servicesDomain: selectedEndpoints.servicesDomain,
          configVersion: selectedEndpoints.configVersion,
          investor: isInvestorLogin,
        },
        credentials: {
          accessToken,
          refreshToken,
          expiresAt: expiresAtIso,
        },
        account: {
          name: accountName,
          serverName: effectiveServerName,
          logoUrl: effectiveLogoUrl,
          accountType,
          accountEnvironmentSource,
        },
      }, commitAuthorization);

      const committedProvenance = getActiveBrokerSessionProvenance(committedSession.session);
      recordAccountJournalEvent(`broker detail login succeeded on ${canonicalBrokerId}`, {
        level: 'success',
        accountLogin: savedLogin,
      });

      // Register saved-account & password persistence so an immediate OTA reload flushes it
      // before `Updates.reloadAsync()` even if the deferred post-navigation frame has not fired yet.
      const runBrokerDetailCredentialPersistence = registerPendingPostAuthCredentialWork(() => {
        upsertSavedAccount({
          login: savedLogin,
          name: accountName,
          brokerId: canonicalBrokerId,
          server: effectiveServerName,
          serverUrl: effectiveServerUrl,
          logoUrl: effectiveLogoUrl,
          accountType,
          accountEnvironmentSource,
          ...(responseAccountGroup ? { rawGroup: responseAccountGroup } : {}),
          lastUsedAt: Date.now(),
          hasCredentials: savePassword,
        });

        if (savePassword) {
          setSavedAccountPassword(canonicalBrokerId, savedLogin, trimmedPassword).catch(() => undefined);
          void saveSavedLoginCredentials(
            {
              broker: canonicalBrokerId,
              server_url: effectiveServerUrl,
              logo_url: effectiveLogoUrl,
              login: savedLogin,
              pass: trimmedPassword,
            },
            { getItem: getSecureItemAsync, setItem: setSecureItemAsync },
          ).catch(() => undefined);
        } else {
          removeSavedAccountPassword(canonicalBrokerId, savedLogin).catch(() => undefined);
          void clearSavedLoginPassword(canonicalBrokerId, savedLogin, {
            getItem: (key) => getSecureItemAsync(key),
            setItem: setSecureItemAsync,
          }).catch(() => undefined);
        }
      });

      // Step 7: Navigate immediately to Quotes, then run saved-account, secure-storage, and profile refresh work.
      router.replace('/(tabs)/quotes');
      didStartSuccessNavigation = true;
      scheduleBrokerDetailPostLoginWork(() => {
        runBrokerDetailCredentialPersistence();

        // Seed persistence before the refresh starts so even a synchronous
        // test/mock response has a matching row to update.
        void refreshActiveAccountEnvironment(committedProvenance).catch(() => undefined);

        // Name from /account/{login}, server from /broker/config (contract v3).
        void enrichSignedInAccountProfile({
          provenance: committedProvenance,
          brokerId: canonicalBrokerId,
          accountLogin: savedLogin,
        }).catch(() => undefined);

        void invalidateSessionQueryRoots(
          queryClient,
          committedSession.session.cacheNamespace,
          ['accountDetail', 'brokerConfig'],
        );

        // Best-effort: refresh broker config so AccountsScreen shows the
        // correct broker name/server immediately after login.
        if (!isActiveBrokerSessionProvenanceCurrent(committedProvenance)) return;
        void getBrokerConfig(canonicalBrokerId)
          .then((cfg) => {
            if (!isActiveBrokerSessionProvenanceCurrent(committedProvenance)) return;
            queryClient.setQueryData(
              getBrokerConfigQueryKey(committedSession.session.cacheNamespace, canonicalBrokerId),
              cfg,
            );
          })
          .catch(() => undefined);
      });
    } catch (error: any) {
      // Silently ignore cancellations caused by leaving the screen or a newer login overtaking this one.
      if (
        !brokerLoginMountedRef.current ||
        isLoginRequestAbortedError(error) ||
        isStaleBrokerSessionCommitError(error)
      ) {
        return;
      }

      // Redact tokens/passwords from any error message before logging or displaying it.
      const safeErrorMessage = redactSensitiveString(
        typeof error?.message === 'string' && error.message.trim()
          ? error.message
          : t('Invalid credentials'),
      );

      recordAccountJournalEvent(`broker detail login failed: ${safeErrorMessage}`, {
        level: 'error',
        accountLogin: trimmedLogin,
      });

      setModalState({
        visible: true,
        type: 'error',
        title: t('Login Failed'),
        message: safeErrorMessage,
      });
    } finally {
      // Release the single-flight lock and commit authorization regardless of success or error.
      requestInFlightRef.current = false;
      cancelBrokerSessionCommitAuthorization(commitAuthorization);
      if (activeBrokerLoginAttemptRef.current?.authorization === commitAuthorization) {
        activeBrokerLoginAttemptRef.current = null;
      }

      if (!didStartSuccessNavigation) {
        if (brokerLoginMountedRef.current) {
          setIsLoading(false);
        }
      }
    }
  };

  /**
   * Opens a webview or deep link to the broker's password recovery page.
   */
  const handleForgotPassword = () => {
    setForgotPasswordVisible(true);
  };

  const hasServerChoices = serverOptions.length > 1;

  return (
    <Screen>
      <View style={styles.page}>
        {/* Top bar with Back arrow and currently selected broker's name */}
        <View style={styles.header}>
          <Pressable
            style={styles.iconBtn}
            hitSlop={15}
            onPress={onBack}
            activateOnPressIn
            activateOnTouchStart
            latencyLabel="brokerDetail.back"
            latencyBudgetMs={50}
            unstable_pressDelay={0}
          >
            <Ionicons name="arrow-back" size={26} color={T.text} />
          </Pressable>
          <Text style={styles.headerTitle} numberOfLines={1}>{selectedBrokerName}</Text>
        </View>

        {/* Scrollable body: iOS uses native ScrollView keyboard insets; Android root padding is owned by AndroidKeyboardInsetHost */}
        <KeyboardAvoidingView
          style={styles.container}
          enabled={false}
          behavior={undefined}
          keyboardVerticalOffset={0}
        >
          <ScrollView
            ref={scrollRef}
            style={styles.scrollViewport}
            onLayout={handleLoginScrollLayout}
            automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
            canCancelContentTouches={Platform.OS === 'ios'}
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            keyboardShouldPersistTaps="always"
            contentContainerStyle={styles.scrollContent}
          >
            {/* Selected broker account entry surface (memoized so typing Login/Password skips reconciling logo/header) */}
            <BrokerSummaryCard
              selectedBrokerLogoUrl={selectedBrokerLogoUrl}
              brokerInitials={brokerInitials}
              eyebrowLabel={t('Selected broker')}
              selectedBrokerDisplayName={selectedBrokerDisplayName}
              styles={styles}
            />

            {/* New-account registration options (shown only when enabled by broker public config) */}
            {(showDemoSignUp || showRealSignUp) && (
              <View style={styles.optionPanel} testID="broker-detail-sign-up-options">
                {showDemoSignUp && (
                  <Pressable
                    style={({ pressed }) => [
                      styles.optionCommand,
                      pressed && styles.optionCommandPressed,
                    ]}
                    onPress={() => navigateToRegister('demo')}
                    activateOnPressIn={Platform.OS !== 'ios'}
                    activateOnTouchStart={Platform.OS !== 'ios'}
                    latencyLabel="brokerDetail.openDemo"
                    unstable_pressDelay={0}
                  >
                    <View style={[styles.optionIcon, styles.optionIconDemo]}>
                      <Ionicons name="school" size={18} color="#FFFFFF" />
                    </View>
                    <View style={styles.optionTextWrap}>
                      <Text style={styles.optionTitle}>{t('Open a demo account')}</Text>
                      <Text style={styles.optionSub} numberOfLines={2}>
                        {t('To learn trading and to test your strategies')}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={T.textSub} />
                  </Pressable>
                )}

                {showDemoSignUp && showRealSignUp && <View style={styles.optionDivider} />}

                {showRealSignUp && (
                  <Pressable
                    style={({ pressed }) => [
                      styles.optionCommand,
                      hasActiveRealAccount && styles.optionRowDisabled,
                      pressed && !hasActiveRealAccount && styles.optionCommandPressed,
                    ]}
                    onPress={() => {
                      if (hasActiveRealAccount) return;
                      navigateToRegister('real');
                    }}
                    disabled={hasActiveRealAccount}
                    activateOnPressIn={Platform.OS !== 'ios'}
                    latencyLabel="brokerDetail.openReal"
                    unstable_pressDelay={0}
                  >
                    <View style={[styles.optionIcon, styles.optionIconReal]}>
                      <Ionicons name="trending-up" size={18} color="#FFFFFF" />
                    </View>
                    <View style={styles.optionTextWrap}>
                      <Text
                        style={[
                          styles.optionTitle,
                          hasActiveRealAccount && styles.optionTitleDisabled,
                        ]}
                      >
                        {t('Open a real account')}
                      </Text>
                      <Text
                        style={[
                          styles.optionSub,
                          hasActiveRealAccount && styles.optionSubDisabled,
                        ]}
                        numberOfLines={2}
                      >
                        {t('For live trading, additional identification is required')}
                      </Text>
                    </View>
                    {!hasActiveRealAccount && (
                      <Ionicons name="chevron-forward" size={18} color={T.textSub} />
                    )}
                  </Pressable>
                )}
              </View>
            )}

            {/* Existing-account login card: Login ID, Password, Server switcher, Save Password, and Login button */}
            <View style={styles.loginPanel}>
              <View style={styles.panelHeader}>
                <View style={styles.panelTitleTopRow}>
                  <View style={styles.panelTitleRow}>
                    <Text style={styles.panelEyebrow}>{t('Existing account')}</Text>
                  </View>
                </View>
                <Text style={styles.sectionTitle} numberOfLines={1}>
                  {t('Login to an existing account')}
                </Text>
              </View>

              <View style={styles.fieldGroup}>
                {/* Account login ID input */}
                <View style={styles.fieldBlock}>
                  <Text style={styles.inputLabel}>{t('Login')}</Text>
                  <View style={styles.inputShell}>
                    <Ionicons name="person-outline" size={19} color={T.textMuted} />
                    <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                      {autofillReset.isFieldShielded('login') ? (
                        <Text pointerEvents="none" numberOfLines={1} style={{ position: 'absolute', left: 0, right: 0, color: T.textMuted, fontSize: FONT_SIZE.xl }}>
                          {t('Login')}
                        </Text>
                      ) : null}
                      {autofillReset.showFieldFallbackCaret('login') ? (
                        <View pointerEvents="none" style={{ position: 'absolute', left: 1, width: 2, height: 22, borderRadius: 1, backgroundColor: T.accent }} />
                      ) : null}
                      <TextInput
                        key={autofillReset.getFieldKey('login')}
                        ref={loginInputRef}
                        style={[styles.input, autofillReset.getFieldShieldStyle('login')]}
                        value={loginValue}
                        onChangeText={(next) => {
                          userEditedLoginRef.current = true;
                          if (next.trim() !== loginValueRef.current.trim()) {
                            userEditedPasswordRef.current = false;
                          }
                          setLoginValue(next);
                          autofillReset.handleFieldChange('login', next);
                        }}
                        onFocus={handleLoginInputFocus}
                        onBlur={handleLoginInputBlur}
                        onSubmitEditing={() => passwordInputRef.current?.focus()}
                        autoCapitalize="none"
                        autoCorrect={false}
                        spellCheck={false}
                        importantForAutofill="no"
                        autoComplete="off"
                        textContentType="none"
                        keyboardType="default"
                        returnKeyType="next"
                        selectionColor={T.accent}
                        cursorColor={T.accent}
                        underlineColorAndroid="transparent"
                        placeholder={t('Login')}
                        placeholderTextColor={T.textMuted}
                      />
                    </View>
                  </View>
                </View>

                {/* Password input with eye toggle */}
                <View style={styles.fieldBlock}>
                  <Text style={styles.inputLabel}>{t('Password')}</Text>
                  <View style={styles.inputShell}>
                    <Ionicons name="lock-closed-outline" size={19} color={T.textMuted} />
                    <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                      {autofillReset.isFieldShielded('password') ? (
                        <Text pointerEvents="none" numberOfLines={1} style={{ position: 'absolute', left: 0, right: 0, color: T.textMuted, fontSize: FONT_SIZE.xl }}>
                          {t('Password')}
                        </Text>
                      ) : null}
                      {autofillReset.showFieldFallbackCaret('password') ? (
                        <View pointerEvents="none" style={{ position: 'absolute', left: 1, width: 2, height: 22, borderRadius: 1, backgroundColor: T.accent }} />
                      ) : null}
                      <TextInput
                        key={autofillReset.getFieldKey('password')}
                        ref={passwordInputRef}
                        style={[styles.input, autofillReset.getFieldShieldStyle('password')]}
                        value={passwordValue}
                        onChangeText={(next) => {
                          userEditedPasswordRef.current = next.length > 0;
                          setPasswordValue(next);
                          autofillReset.handleFieldChange('password', next);
                        }}
                        onFocus={handlePasswordInputFocus}
                        onBlur={handlePasswordInputBlur}
                        onSubmitEditing={submitLogin}
                        autoCapitalize="none"
                        autoCorrect={false}
                        spellCheck={false}
                        importantForAutofill="no"
                        autoComplete="off"
                        textContentType="none"
                        returnKeyType="done"
                        secureTextEntry={!showPassword}
                        selectionColor={T.accent}
                        cursorColor={T.accent}
                        underlineColorAndroid="transparent"
                        placeholder={t('Password')}
                        placeholderTextColor={T.textMuted}
                      />
                    </View>
                    <Pressable
                      style={styles.fieldIconButton}
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={12}
                      activateOnPressIn={Platform.OS !== 'ios'}
                      latencyLabel="brokerDetail.password.toggle"
                      unstable_pressDelay={0}
                    >
                      <Ionicons
                        name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={20}
                        color={T.textSub}
                      />
                    </Pressable>
                  </View>
                </View>

                {/* Broker/server selector row opening the searchable server sheet */}
                <View style={styles.fieldBlock}>
                  <Text style={styles.inputLabel}>{t('Server')}</Text>
                  <Pressable
                    style={({ pressed }) => [
                      styles.inputShell,
                      pressed && hasServerChoices && styles.inputShellPressed,
                    ]}
                    onPress={openServerSelector}
                    disabled={!hasServerChoices}
                    activateOnPressIn={Platform.OS !== 'ios'}
                    latencyLabel="brokerDetail.server.open"
                    unstable_pressDelay={0}
                  >
                    {selectedBrokerLogoUrl ? (
                      <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)', backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                        <Image
                          key={selectedBrokerLogoUrl}
                          source={{ uri: selectedBrokerLogoUrl }}
                          style={styles.serverLogoIcon}
                          resizeMode="contain"
                          resizeMethod={Platform.OS === 'android' ? 'resize' : undefined}
                          accessibilityIgnoresInvertColors
                        />
                      </View>
                    ) : (
                      <Ionicons name="server-outline" size={19} color={T.textMuted} />
                    )}
                    <Text style={styles.serverValue} numberOfLines={1}>
                      {selectedServer.label || '---'}
                    </Text>
                    {hasServerChoices && (
                      <Ionicons name="chevron-down" size={18} color={T.textSub} />
                    )}
                  </Pressable>
                </View>
              </View>

              {/* Save-password toggle and Forgot-password link */}
              <View style={styles.formMetaRow}>
                <Pressable
                  style={styles.checkboxRow}
                  onPress={() => setSavePassword((v) => !v)}
                  hitSlop={10}
                  activateOnPressIn={Platform.OS !== 'ios'}
                  latencyLabel="brokerDetail.savePassword.toggle"
                  unstable_pressDelay={0}
                >
                  <Ionicons
                    name={savePassword ? 'checkbox' : 'square-outline'}
                    size={22}
                    color={savePassword ? primaryBlue : T.textSub}
                  />
                  <Text style={styles.checkboxText}>{t('Save password')}</Text>
                </Pressable>

                <Pressable
                  style={styles.forgotBtn}
                  onPress={handleForgotPassword}
                  hitSlop={10}
                  activateOnPressIn={Platform.OS !== 'ios'}
                  latencyLabel="brokerDetail.forgotPassword.open"
                  unstable_pressDelay={0}
                >
                  <Text style={styles.forgotText}>{t('Forgot password?')}</Text>
                </Pressable>
              </View>

              {/* Primary Login submit button with spinner while authenticating */}
              <Pressable
                style={({ pressed }) => [
                  styles.loginBtn,
                  (pressed || isLoading) && styles.loginBtnPressed,
                ]}
                onPress={submitLogin}
                disabled={isLoading}
                activateOnPressIn={Platform.OS !== 'ios'}
                latencyLabel="brokerDetail.login.submit"
                journalActionLabel="pressed broker detail Login button"
                journalActionSource="Actions"
                unstable_pressDelay={0}
              >
                {isLoading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.loginBtnText}>{t('Login')}</Text>
                )}
              </Pressable>
            </View>

          </ScrollView>
        </KeyboardAvoidingView>

        {/* Login validation / error status popup overlay */}
        {modalState.visible && (
          <View
            style={[
              styles.modalOverlay,
              {
                paddingTop: Math.max(24, insets.top + 12),
                paddingBottom: Math.max(24, insets.bottom + 12),
                paddingLeft: Math.max(24, insets.left + 16),
                paddingRight: Math.max(24, insets.right + 16),
              },
            ]}
          >
            <Pressable
              style={StyleSheet.absoluteFillObject}
              onPress={() => setModalState((p) => ({ ...p, visible: false }))}
              activateOnPressIn
              latencyLabel="brokerDetail.modal.dismiss"
              unstable_pressDelay={0}
            />
            <View style={[styles.modalCard, { maxHeight: '100%' }]}>
              <ScrollView
                bounces={false}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
                style={{ width: '100%' }}
                contentContainerStyle={{ alignItems: 'center' }}
              >
                <View
                  style={[
                    styles.modalIcon,
                    modalState.type === 'error' && { backgroundColor: T.trading.sell.primary },
                  ]}
                >
                  <Ionicons
                    name={modalState.type === 'success' ? 'checkmark' : 'close'}
                    size={28}
                    color="#FFFFFF"
                  />
                </View>
                <Text style={styles.modalTitle}>{modalState.title}</Text>
                <Text style={styles.modalMessage}>{modalState.message}</Text>
              </ScrollView>
            </View>
          </View>
        )}

        {/* ── Forgot password popup ── MT5 parity: no icon, left-aligned text,
            single right-aligned "Skip" action. */}
        {forgotPasswordVisible && (
          <View
            style={[
              styles.modalOverlay,
              {
                paddingTop: Math.max(24, insets.top + 12),
                paddingBottom: Math.max(24, insets.bottom + 12),
                paddingLeft: Math.max(24, insets.left + 16),
                paddingRight: Math.max(24, insets.right + 16),
              },
            ]}
          >
            <Pressable
              style={StyleSheet.absoluteFillObject}
              onPress={() => setForgotPasswordVisible(false)}
              activateOnPressIn
              latencyLabel="brokerDetail.forgot.dismiss"
              unstable_pressDelay={0}
            />
            <View style={[styles.forgotCard, { maxHeight: '100%' }]}>
              <ScrollView
                bounces={false}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
              >
                <Text style={styles.forgotTitle}>{t('Forgot password?')}</Text>
                <Text style={styles.forgotBody}>
                  {t('Unfortunately, the password cannot be recovered. Please open a new demo account.')}
                </Text>
                <View style={styles.forgotActions}>
                  <Pressable
                    hitSlop={10}
                    onPress={() => setForgotPasswordVisible(false)}
                    activateOnPressIn={Platform.OS !== 'ios'}
                    latencyLabel="brokerDetail.forgot.skip"
                    unstable_pressDelay={0}
                  >
                    <Text style={styles.forgotSkip}>{t('Skip')}</Text>
                  </Pressable>
                </View>
              </ScrollView>
            </View>
          </View>
        )}

        {/* Mount the route-local sheet only once requested or idle pre-warmed
            after first paint so Frame 0 stays fast and Server taps glide smoothly. */}
        {(() => {
          const activeSheet =
            actionSheet ?? (serverSheetPrewarmed && hasServerChoices ? prewarmedServerSheetConfig : null);
          if (activeSheet === null) return null;
          return (
            <ActionSheet
              visible={actionSheet !== null}
              title={activeSheet.title}
              presentation={activeSheet.presentation}
              actions={activeSheet.actions}
              onClose={hideBrokerDetailActionSheet}
              searchable={activeSheet.searchable}
              searchPlaceholder={activeSheet.searchPlaceholder}
              detent={activeSheet.detent}
              minimumTopInset={activeSheet.minimumTopInset}
              deferOffscreenActions={activeSheet.deferOffscreenActions}
              maximumVisibleActionRows={activeSheet.maximumVisibleActionRows}
              keepFullHeightOnKeyboard={activeSheet.keepFullHeightOnKeyboard}
              instantOpen={activeSheet.instantOpen}
              entryMotion={activeSheet.entryMotion}
              mt5SlideMotionProfile={activeSheet.mt5SlideMotionProfile}
              immediateHostHideOnClose={activeSheet.immediateHostHideOnClose}
              runActionAfterClose={activeSheet.runActionAfterClose}
              androidKeyboardAvoidance={activeSheet.androidKeyboardAvoidance}
            />
          );
        })()}
        <InvestorReadOnlyLoginModal
          visible={investorLoginConfirm.isOpen}
          accountLogin={investorLoginConfirm.prompt?.accountLogin ?? ''}
          brokerName={investorLoginConfirm.prompt?.brokerName ?? ''}
          onUseMasterPassword={investorLoginConfirm.handleUseMasterPassword}
          onConfirmReadOnly={investorLoginConfirm.handleConfirmReadOnly}
          onDismiss={investorLoginConfirm.handleDismiss}
        />
      </View>
    </Screen>
  );
}

const MT5_BLUE = '#0a84ff';

// Builds light/dark theme-aware styles for the Broker Detail screen and modals.
const makeStyles = (
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeLeft = 0,
  safeRight = 0,
) => {
  // Pure white card surface in light mode; subtle elevated slate in dark mode.
  // Keeps the form area visually distinct from the device chrome on both themes.
  const pageBg = T.bg;
  const surface = isDark ? T.glass2 : '#FFFFFF';
  const softSurface = isDark ? 'rgba(255,255,255,0.045)' : '#F8FAFC';
  const dividerColor = isDark ? T.borderSubtle : 'rgba(15,23,42,0.08)';
  const cardBorder = isDark ? T.border : 'rgba(15,23,42,0.08)';
  const cardShadowColor = isDark ? '#000000' : '#0F172A';

  return StyleSheet.create({
    // ── Outer layout, scroll viewport, and top navigation bar ────────────────
    page: { flex: 1, backgroundColor: pageBg },
    container: { flex: 1, backgroundColor: pageBg },
    scrollViewport: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 16 + safeLeft,
      paddingRight: 16 + safeRight,
      paddingTop: safeTop + 8,
      paddingBottom: 12,
      gap: 8,
      backgroundColor: pageBg,
    },

    iconBtn: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
    },

    scrollContent: {
      flexGrow: 1,
      paddingLeft: 20 + safeLeft,
      paddingRight: 20 + safeRight,
      paddingBottom: 48,
      backgroundColor: pageBg,
    },

    divider: {
      height: 1,
      backgroundColor: dividerColor,
      marginLeft: 20 + safeLeft,
      marginRight: 20 + safeRight,
    },

    // ── Selected broker summary card (logo/initials and broker title) ────────
    brokerSummaryCard: {
      marginTop: 4,
      marginBottom: 10,
      padding: 14,
      borderRadius: 18,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
      shadowColor: cardShadowColor,
      shadowOpacity: isDark ? 0.24 : 0.06,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: isDark ? 2 : 1,
    },

    brokerSummaryTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    brokerLogoMark: {
      width: 48,
      height: 48,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#2563EB',
    },

    brokerLogoMarkTransparent: {
      backgroundColor: 'transparent',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)',
    },

    brokerLogoText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    brokerLogoImage: {
      width: 38,
      height: 38,
    },

    brokerSummaryBody: {
      flex: 1,
      minWidth: 0,
    },

    brokerKickerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginBottom: 4,
    },

    brokerEyebrow: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
      marginBottom: 3,
    },

    brokerName: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    brokerServerPill: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      maxWidth: '100%',
      gap: 6,
      marginTop: 8,
      paddingHorizontal: 9,
      minHeight: 28,
      borderRadius: 14,
      backgroundColor: softSurface,
      borderWidth: 1,
      borderColor: dividerColor,
    },

    brokerServerLine: {
      color: T.textSub,
      flexShrink: 1,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    readyPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 9,
      minHeight: 26,
      borderRadius: 13,
      backgroundColor: isDark ? T.upGlow : T.upGlow,
    },

    readyDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: T.trading.profit,
    },

    readyText: {
      color: T.trading.profit,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    // ── Demo & Real account registration option card ─────────────────────────
    optionPanel: {
      marginBottom: 12,
      borderRadius: 18,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
      shadowColor: cardShadowColor,
      shadowOpacity: isDark ? 0.18 : 0.04,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: isDark ? 2 : 1,
      overflow: 'hidden',
    },

    optionCommand: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 78,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },

    optionCommandPressed: {
      backgroundColor: softSurface,
    },

    optionDivider: {
      height: 1,
      marginLeft: 64,
      backgroundColor: dividerColor,
    },

    optionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 14,
      gap: 14,
    },

    optionRowDisabled: {
      opacity: 0.55,
    },

    optionIcon: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },

    optionIconDemo: {
      backgroundColor: '#2563EB',
    },

    // Disabled real account still shows a pale-blue circle in MT5; only the
    // surrounding row opacity is dropped, not the brand color.
    optionIconReal: {
      backgroundColor: '#2563EB',
    },

    optionTextWrap: {
      flex: 1,
      minWidth: 0,
    },

    optionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 18,
    },

    optionTitleDisabled: {
      color: T.textMuted,
    },

    optionSub: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      marginTop: 3,
    },

    optionSubDisabled: {
      color: T.textDimmed,
    },

    optionModePill: {
      overflow: 'hidden',
      color: '#2563EB',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.10)',
    },

    optionModePillDisabled: {
      color: T.textDimmed,
      backgroundColor: isDark ? 'rgba(148,163,184,0.10)' : 'rgba(148,163,184,0.16)',
    },

    // ── Existing-account login panel, credential inputs, and submit button ───
    loginPanel: {
      padding: 16,
      borderRadius: 18,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
      shadowColor: cardShadowColor,
      shadowOpacity: isDark ? 0.22 : 0.06,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 10 },
      elevation: isDark ? 3 : 1,
    },

    panelHeader: {
      gap: 8,
      marginBottom: 16,
    },

    panelTitleTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },

    panelTitleRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },

    panelIconMark: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.10)',
    },

    panelEyebrow: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
    },

    securePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 9,
      minHeight: 28,
      borderRadius: 14,
      backgroundColor: isDark ? T.upGlow : T.upGlow,
    },

    secureText: {
      color: T.trading.profit,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },

    sectionHeader: {
      alignItems: 'center',
      paddingVertical: 16,
    },

    sectionTitle: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      lineHeight: 22,
    },

    fieldGroup: {
      gap: 12,
    },

    fieldBlock: {
      gap: 7,
    },

    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      minHeight: 52,
      gap: 12,
    },

    inputLabel: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
      letterSpacing: 0,
    },

    inputShell: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 50,
      paddingHorizontal: 13,
      borderRadius: 14,
      backgroundColor: softSurface,
      borderWidth: 1,
      borderColor: dividerColor,
    },

    inputShellPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#F1F5F9',
    },

    input: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.xl,
      padding: 0,
      paddingVertical: 12,
      backgroundColor: 'transparent',
      borderWidth: 0,
      borderColor: 'transparent',
      shadowOpacity: 0,
      elevation: 0,
    },

    fieldIconButton: {
      width: 34,
      height: 34,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 17,
    },

    serverValue: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    serverLogoIcon: {
      width: 22,
      height: 22,
      borderRadius: 6,
    },

    formMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      marginTop: 14,
      marginBottom: 14,
    },

    checkboxRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 36,
      flexShrink: 1,
    },

    checkboxText: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
    },

    forgotBtn: {
      paddingVertical: 8,
      flexShrink: 0,
    },

    forgotText: {
      color: primaryBlue,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    loginBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: primaryBlue,
      minHeight: 54,
      borderRadius: 16,
      shadowColor: primaryBlue,
      shadowOpacity: 0.3,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    },

    loginBtnPressed: { opacity: 0.85 },
    loginBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0,
    },

    // ── Status popup and Forgot Password dialog overlays ─────────────────────
    modalOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
      zIndex: 999,
      elevation: 999,
    },

    modalCard: {
      width: '85%',
      maxWidth: 340,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderRadius: 24,
      padding: 24,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: isDark ? T.borderMedium : 'rgba(0,0,0,0.08)',
    },

    modalIcon: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: '#34C759',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 14,
    },

    modalTitle: {
      color: T.text,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      marginBottom: 8,
    },

    modalMessage: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      textAlign: 'center',
      lineHeight: 18,
    },

    // MT5-style "Forgot password?" card — square corners, no icon, left-aligned
    // body copy, single bottom-right Skip link.
    forgotCard: {
      width: '85%',
      maxWidth: 360,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderRadius: 6,
      paddingHorizontal: 22,
      paddingTop: 22,
      paddingBottom: 12,
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? T.borderMedium : 'transparent',
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
      elevation: 10,
    },

    forgotTitle: {
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      marginBottom: 14,
    },

    forgotBody: {
      color: T.textSub,
      fontSize: FONT_SIZE.lg,
      lineHeight: 22,
      marginBottom: 22,
    },

    forgotActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      paddingVertical: 6,
    },

    forgotSkip: {
      color: MT5_BLUE,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
  });
};

export default BrokerDetailScreen;
