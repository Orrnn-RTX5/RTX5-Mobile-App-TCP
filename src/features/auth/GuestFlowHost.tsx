// =============================================================================
// FILE: src/features/auth/GuestFlowHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Acts as the central "brain" and modal host for guest browsing, broker
// selection, signing in, and creating a demo account. It sits near the root of
// the app and owns one shared full-screen `Modal` that switches cleanly between
// the broker picker, the "Trading Account Required" choice sheet, the Login
// form, and the Demo Account signup form.
//
// KEY RESPONSIBILITIES:
// 1. Startup guest broker: Automatically connects guests to a working public
//    broker feed on launch so live Quotes and Charts work right away, and falls
//    back to another broker if a guest feed fails.
// 2. Broker configuration: Fetches public broker settings (and demo group
//    defaults like leverage, currency, and starting balance on local TCP setups).
// 3. Authentication & session commit: Submits login or demo registration
//    requests, handles rate-limit retry countdowns, saves passwords if the user
//    opted in, commits the authenticated broker session, and triggers app
//    hydration (loading account details, trading policies, and allowed symbols).
// 4. Trade intent handoff: If a guest tapped Buy/Sell before signing in, opens
//    a pre-filled order ticket for review once login and hydration succeed.
//
// WORDS USED:
// - Public broker context: The currently selected broker's public server URLs
//   used for unauthenticated (guest) market quotes and auth endpoints.
// - Hydration (`bootstrapApp`): Fetching the user's account profile, balances,
//   trading rules, and allowed symbols from the server right after signing in.
// - Cache namespace (`cacheNamespace`): A unique key identifying a specific
//   broker + account session so cached data never mixes across accounts.
// - Launch cover: A pre-rendered, display-only snapshot shown for a split
//   second while the real native Modal mounts on top.
// =============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Modal, StatusBar } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { useBrokerDirectory } from '../../query/broker';
import { useUserPreferences } from '../../state/userPreferences';
import { useTheme } from '../../ui/theme/useTheme';
import { createPublicBrokerContext, getPublicBrokerContext, setPublicBrokerContext, subscribePublicBrokerContext, publicBrokerFetch, isPublicBrokerContextCurrent } from '../../state/publicBrokerContext';
import { captureActiveBrokerSession, getActiveBrokerSessionProvenance } from '../../state/activeBrokerSession';
import { getAuthFlowState, subscribeAuthFlow, dismissAuthFlow, showAuthForm, beginAuthBrokerSelection, cancelAuthBrokerSelection, beginAuthSubmission, isAuthAttemptCurrent, setAuthProgress, completeAuthenticatedLogin, completeAuthenticatedFlow, retainAuthEntryHandoff, openAuthFlow, completeDeferredAuthEntry } from '../trade/authFlowState';
import { authenticateGuest, demoRegistrationBody, GuestAuthError, loginRequestBody, isDemoRegistrationEnabled } from '../../api/guestAuthentication';
import { authorizeBrokerSessionCommit, cancelBrokerSessionCommitAuthorization, commitBrokerSession, logoutBrokerSession } from '../../services/brokerSessionCoordinator';
import { clearLegacyAuthSessionCredentials } from '../../state/brokerSessionStorage';
import { selectGuestBroker } from '../../services/selectGuestBroker';
import { switchTcpBroker } from '../../api/broker';
import { bootstrapApp } from '../../services/bootstrapApp';
import { acceptTradingHydration } from '../../services/tradingAccess';
import { getOrrnnDemoPublicMarketCatalog } from '../../api/orrnnDemoPublicMarket';
import type { BrokerSessionCommitAuthorization } from '../../services/brokerSessionCoordinator';
import { extractMarketSymbols } from '../../domain/marketSymbols';
import { normalizeSymbol } from '../../domain/symbols';
import { DemoAccountScreen } from './DemoAccountScreen';
import { releaseDemoAccountLaunchCoverAfterPresented } from './demoAccountLaunchCoverController';
import { releaseLoginAccountLaunchCoverAfterPresented } from './loginAccountLaunchCoverController';
import { resolveLoginBrokerPresentation } from './loginBrokerPresentation';
import { LoginAccountScreen } from './LoginAccountScreen';
import { GuestBrokerPicker } from '../settings/BrokersScreen/BrokersScreen';
import { buildBrokerDirectoryRows } from '../settings/BrokersScreen/brokerDirectoryRows';
import { setSavedAccountPassword, removeSavedAccountPassword, getSavedAccountPassword, resolveSavedCredentialsForBroker, useSavedAccounts } from '../../state/savedAccounts';
import { clearSavedLoginPassword, saveSavedLoginCredentials } from '../../state/savedLoginCredentials';
import { getSecureItemAsync, setSecureItemAsync } from '../../utils/secureStorage';
import { toBrokerServiceRoot } from '../../api/brokerRouting';
import { scheduleAuthRetryCountdown } from './authRetryCountdown';
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';
import { resolveDemoAccountPolicy } from './demoAccountPolicy';
import type { PublicBrokerContext } from '../../state/publicBrokerContext';
import { getDemoBrokerOptions } from './demoBrokerOptions';
import { resolveStartupGuestBroker } from './startupGuestBroker';
import { hideBrokersLaunch } from '../settings/brokersLaunchController';
import { ActionSheet, dismissTopmostOpenActionSheet } from '../../ui/components/ActionSheet';

const GUEST_MODAL_ORIENTATIONS: Array<'portrait' | 'portrait-upside-down' | 'landscape' | 'landscape-left' | 'landscape-right'> = [
  'portrait',
  'portrait-upside-down',
  'landscape',
  'landscape-left',
  'landscape-right',
];

// Dismisses the keyboard on the next visual frame so POST /auth/login leaves
// the device on Frame 0 instead of stalling behind UIKit's keyboard animation.
const scheduleGuestAuthKeyboardDismiss = () => {
  const dismissKeyboard = () => Keyboard.dismiss();
  if (typeof globalThis.requestAnimationFrame === 'function') {
    globalThis.requestAnimationFrame(dismissKeyboard);
    return;
  }
  setTimeout(dismissKeyboard, 0);
};

// Native text/autofill events update this ref before React commits a render,
// so an immediate Login tap submits the latest value on its first attempt.
function useImmediateField<T>(initial: T) {
  const [value, update] = useState(initial);
  const current = useRef(value);
  const setValue = useCallback((next: T) => { current.current = next; update(next); }, []);

  return [value, setValue, current] as const;
}

// Whichever pre-built launch copy stood in for the dialog is released once
// the dialog itself is on screen.
function releaseLaunchCoversAfterPresented() {
  releaseDemoAccountLaunchCoverAfterPresented();
  releaseLoginAccountLaunchCoverAfterPresented();
}

const EMPTY_DEMO_BROKER_OPTIONS: ReturnType<typeof getDemoBrokerOptions> = [];
const EMPTY_BROKER_PICKER_ACTIONS: Array<{ label: string; subtitle?: string; selected?: boolean; disabled?: boolean; onPress: () => void }> = [];

const SAVED_PASSWORD_LOOKUP_DEBOUNCE_MS = 300;

const GUEST_OTP_CHALLENGE_PATTERN =
  /(?:^|[^a-z0-9])(?:otp|totp|2fa|two[-_ ]?factor|mfa|requires[-_ ]?2fa)(?:[^a-z0-9]|$)/i;

function isGuestLoginOtpChallengeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    otpRequired?: unknown;
    requires_2fa?: unknown;
    otp_required?: unknown;
    two_factor_required?: unknown;
    totp_required?: unknown;
    mfa_required?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (
    candidate.otpRequired === true ||
    candidate.requires_2fa === true ||
    candidate.otp_required === true ||
    candidate.two_factor_required === true ||
    candidate.totp_required === true ||
    candidate.mfa_required === true
  ) {
    return true;
  }
  const text = [
    typeof candidate.code === 'string' ? candidate.code : '',
    typeof candidate.message === 'string' ? candidate.message : '',
  ].join(' ');
  return GUEST_OTP_CHALLENGE_PATTERN.test(text);
}

// Isolated 1-second countdown leaf so rate-limit ticks never re-render the
// surrounding 888-line GuestFlowHost or active Login/Demo form.
function GuestAuthRetryText({ retryAt }: { retryAt: number }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!retryAt) return;
    return scheduleAuthRetryCountdown(retryAt, setNow);
  }, [retryAt]);

  const remaining = Math.ceil((retryAt - now) / 1000);
  return remaining > 0 ? <>{`Try again in ${remaining} seconds.`}</> : null;
}

// Determines whether a theme surface hex color is dark so Android Modal status bar icons
// can sync cleanly without adding extra runtime module dependencies.
function isDarkModalBackground(bg: unknown): boolean {
  if (typeof bg !== 'string') return false;
  const hex = bg.trim().replace(/^#/, '');
  if (hex.length === 3) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    return (r * 299 + g * 587 + b * 114) / 1000 < 128;
  }
  if (hex.length >= 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 < 128;
  }
  return false;
}

// Main root host component that coordinates guest broker selection, login,
// demo signup, and the shared full-screen authentication dialog.
export function GuestFlowHost() {
  const T = useTheme();
  const pathname = usePathname();
  const previousPath = useRef(pathname);

  // Subscribe to shared auth flow state, active public broker endpoints, and broker directory.
  const flow = useSyncExternalStore(subscribeAuthFlow, getAuthFlowState, getAuthFlowState);
  const context = useSyncExternalStore(subscribePublicBrokerContext, getPublicBrokerContext, getPublicBrokerContext);
  const brokerId = useUserPreferences(state => state.brokerId);
  const isLoggedIn = useUserPreferences(state => state.isLoggedIn);
  const savedAccountsHydrated = useSavedAccounts(state => state.hasHydrated);
  const [brokerPickerVisible, setBrokerPickerVisible] = useState(false);
  const busy = flow.screen === 'submitting' || flow.screen === 'hydrating';
  const visible = !['guest', 'ready'].includes(flow.screen);
  const directoryNeeded = visible || brokerPickerVisible || (!isLoggedIn && !context);
  const directory = useBrokerDirectory(directoryNeeded);
  const demoBrokerOptions = useMemo(
    () => (flow.form === 'demo' ? getDemoBrokerOptions(directory.data) : EMPTY_DEMO_BROKER_OPTIONS),
    [directory.data, flow.form],
  );
  const selectedDemoBroker = useMemo(
    () => demoBrokerOptions.find(broker => broker.brokerId === flow.context?.brokerId),
    [demoBrokerOptions, flow.context?.brokerId],
  );

  // Form inputs (backed by immediate refs for instant autofill), broker config,
  // error messages, rate-limit retry timer, and broker-picker sheet visibility.
  const [name, setName, nameValue] = useImmediateField(''); const [identity, setIdentity, identityValue] = useImmediateField('');
  const [phone, setPhone, phoneValue] = useImmediateField('');
  const [password, setPassword, passwordValue] = useImmediateField(''); const [confirmation, setConfirmation, confirmationValue] = useImmediateField('');
  const [investorPassword, setInvestorPassword, investorPasswordValue] = useImmediateField('');
  const [otpCode, setOtpCode, otpCodeValue] = useImmediateField('');
  const [showOtpField, setShowOtpField] = useState(false);
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpErrorMessage, setOtpErrorMessage] = useState('');
  const resetOtpChallengeState = useCallback(() => {
    setOtpCode('');
    setOtpRequired(false);
    setShowOtpField(false);
    setOtpErrorMessage('');
  }, [setOtpCode]);
  const [brokerConfig, setBrokerConfig] = useState<{ context: PublicBrokerContext; payload: any } | null>(null);
  const config = brokerConfig?.context === context ? brokerConfig.payload : null;
  const [registeredAccount, setRegisteredAccount] = useState<{ attempt: number; metadata: Record<string, unknown> } | null>(null);
  const [localError, setLocalError] = useState('');
  const brokerPickerRequest = useRef(0);
  const pickerRequest = brokerPickerRequest.current;
  const startupBrokerSelectionAttempted = useRef(false);
  const failedGuestBrokersRef = useRef(new Set<string>());
  const [retryAt, setRetryAt] = useState(0);
  const [rateForm, setRateForm] = useState<'login' | 'demo'>('demo');
  const [ambiguous, setAmbiguous] = useState(false);
  const [remember, setRemember, rememberValue] = useImmediateField(true);
  const userEditedIdentityRef = useRef(false);
  const userEditedPasswordRef = useRef(false);
  const autoFilledLoginRef = useRef('');
  const savedPasswordCacheRef = useRef<Map<string, string | null>>(new Map());
  const previousContextBrokerKeyRef = useRef('');
  const loginVariant = useRef<'login' | 'broker'>('login');
  if (flow.screen === 'choice') loginVariant.current = flow.variant ?? 'broker';
  else if (flow.screen === 'guest' || flow.screen === 'ready') loginVariant.current = 'login';

  // Track the in-flight login attempt and any session commit started by this dialog.
  const authorization = useRef<BrokerSessionCommitAuthorization | null>(null);
  const committedNamespace = useRef<string | null>(null);
  const submitting = useRef<number | null>(null);

  // Whenever the auth flow resets back to guest, wipe all sensitive form inputs
  // and cancel any unfinished session commit authorization.
  useEffect(() => subscribeAuthFlow(() => {
    if (getAuthFlowState().screen !== 'guest') return;
    brokerPickerRequest.current += 1;
    setBrokerPickerVisible(false);
    cancelBrokerSessionCommitAuthorization(authorization.current);
    authorization.current = null;
    committedNamespace.current = null;
    submitting.current = null;
    userEditedIdentityRef.current = false;
    userEditedPasswordRef.current = false;
    autoFilledLoginRef.current = '';
    setName(''); setIdentity(''); setPhone(''); setPassword(''); setConfirmation('');
    setInvestorPassword('');
    resetOtpChallengeState();
    setRemember(true);
    setLocalError(''); setAmbiguous(false);
    setRegisteredAccount(null);
  }), [setIdentity, setPassword, setPhone, setName, setConfirmation, setInvestorPassword, setRemember, resetOtpChallengeState]);

  // Clean up any pending authorization or open auth flow if the root host unmounts.
  useEffect(() => () => { brokerPickerRequest.current += 1; cancelBrokerSessionCommitAuthorization(authorization.current); dismissAuthFlow(); }, []);

  // Close the broker picker on navigation and cancel abandoned login flows if
  // the user navigates away to an unrelated screen.
  useEffect(() => {
    const previous = previousPath.current; previousPath.current = pathname;
    if (previous !== pathname) { brokerPickerRequest.current += 1; setBrokerPickerVisible(false); }
    if (completeDeferredAuthEntry(pathname)) return;
    if (previous === pathname || ['guest', 'ready'].includes(getAuthFlowState().screen)) return;

    // Child entry effects can open the dialog before this route effect runs.
    // Keep both steps of that owned handoff; unrelated navigation still cancels.
    if (retainAuthEntryHandoff(pathname)) return;
    const committed = committedNamespace.current;
    dismissAuthFlow(); cancelBrokerSessionCommitAuthorization(authorization.current);
    if (committed && captureActiveBrokerSession()?.session.cacheNamespace === committed) void logoutBrokerSession();
  }, [pathname]);

  // Reconcile the active public broker context against the latest broker directory,
  // auto-selecting a working startup guest feed on initial launch if none is set.
  useEffect(() => {
    if (!directory.data) return;
    const activeSelection = captureActiveBrokerSession();

    // The pending public broker can differ from the authenticated account.
    // Directory refreshes reconcile that selection, never the private session.
    const targetBrokerId = context?.brokerId ?? brokerId;
    const normalizedTargetBrokerId = targetBrokerId.trim().toLowerCase();
    const isAutoSelectedDeadGuestBroker =
      !isLoggedIn &&
      !visible &&
      (normalizedTargetBrokerId === 'achiever' || failedGuestBrokersRef.current.has(normalizedTargetBrokerId));

    const exactCandidates = isAutoSelectedDeadGuestBroker
      ? []
      : directory.data.selectableServers.filter(row => row.broker_id === targetBrokerId);

    // Persisted broker IDs can differ only by casing (for example a saved
    // `Orrnn` versus the loopback directory's `orrnn`), so fall back to a
    // case-insensitive match when the exact filter finds nothing.
    const candidates = exactCandidates.length > 0 || isAutoSelectedDeadGuestBroker || !normalizedTargetBrokerId
      ? exactCandidates
      : directory.data.selectableServers.filter(row => row.broker_id.trim().toLowerCase() === normalizedTargetBrokerId);

    const selected =
      candidates.find(row => row.market_api_url === (context?.apiBase ?? activeSelection?.session.apiBase)) ??
      candidates[0] ??
      (!context && isLoggedIn ? resolveStartupGuestBroker(directory.data.selectableServers) ?? undefined : undefined);

    if (!selected) {
      if (context) setPublicBrokerContext(null);
      if (!isLoggedIn && !brokerPickerVisible && getAuthFlowState().screen !== 'select-broker' && !startupBrokerSelectionAttempted.current) {
        // Quotes stays visible while the verified directory supplies a guest
        // feed. Run once so later manual selections cannot be overwritten.
        const startupBroker = resolveStartupGuestBroker(directory.data.selectableServers);
        if (startupBroker) {
          startupBrokerSelectionAttempted.current = true;
          void selectGuestBroker(startupBroker).catch(error => {
            // A transient startup failure must not permanently block the
            // automatic guest broker selection on the next directory read.
            startupBrokerSelectionAttempted.current = false;
            setLocalError(error instanceof Error ? error.message : 'Broker selection could not be completed.');
          });
        }
      }

      return;
    }

    try {
      const verified = createPublicBrokerContext(selected);

      // Restoring a saved selection also finishes startup.
      startupBrokerSelectionAttempted.current = true;

      // Keep guest preferences pointed at the verified broker even when the
      // public context already matches, so guest market data can start now.
      const syncGuestPreferenceBroker = () => {
        const prefs = useUserPreferences.getState();
        if (!prefs.isLoggedIn && !captureActiveBrokerSession() && prefs.brokerId !== verified.brokerId && typeof prefs.setBrokerConnection === 'function') {
          prefs.setBrokerConnection(verified.brokerId, '', selected.logo_url ?? '');
        }
      };

      if (context?.brokerId === verified.brokerId && context.configVersion === verified.configVersion && context.apiBase === verified.apiBase && context.extendedApiBase === verified.extendedApiBase && context.feedWsBase === verified.feedWsBase && context.feedBrokerId === verified.feedBrokerId && context.feedStatusUrl === verified.feedStatusUrl && context.endpoints.tradeWsBase === verified.endpoints.tradeWsBase && context.endpoints.servicesDomain === verified.endpoints.servicesDomain) {
        syncGuestPreferenceBroker();
        return;
      }

      const isLoopbackGuestBroker = !isLoggedIn
        && !captureActiveBrokerSession()
        && (verified.apiBase.includes('127.0.0.1:18404') || selected.server_url?.includes('127.0.0.1:18404'))
        && typeof switchTcpBroker === 'function';

      if (isLoopbackGuestBroker) {
        // Retarget the local TCP bridge and wait (bounded) before exposing
        // the new public context, so the first instruments, quotes, and
        // feed requests never race the bridge teardown and redial.
        let cancelled = false;
        void (async () => {
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          const timer = controller && typeof setTimeout === 'function'
            ? setTimeout(() => { try { controller.abort(); } catch { /* ignore abort errors */ } }, 1500)
            : null;
          try {
            await switchTcpBroker(selected, controller?.signal);
          } catch {
            // Best effort: a slow or failed bridge switch must not block guest selection forever.
          } finally {
            if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer);
          }
          if (!cancelled) {
            setPublicBrokerContext(selected);
            syncGuestPreferenceBroker();
          }
        })();
        return () => { cancelled = true; };
      }

      if (!isLoggedIn && !captureActiveBrokerSession() && typeof switchTcpBroker === 'function') {
        void switchTcpBroker(selected);
      }
      setPublicBrokerContext(selected);
      syncGuestPreferenceBroker();
    } catch (error) { setPublicBrokerContext(null); setLocalError(error instanceof Error ? error.message : 'Invalid broker configuration.'); }
  }, [directory.data, brokerId, context, isLoggedIn, visible, brokerPickerVisible]);

  // Clear stale broker config and sensitive form inputs ONLY when switching to a genuinely
  // different broker (never wiping or hiding pre-filled saved credentials on a same-broker
  // directory refresh or broker-variant choice screen).
  const shouldFetchBrokerConfig = Boolean(context);
  useEffect(() => {
    const currentFlow = getAuthFlowState();
    const nextBrokerKey = (context?.brokerId ?? '').trim().toLowerCase();
    const previousBrokerKey = previousContextBrokerKeyRef.current;
    previousContextBrokerKeyRef.current = nextBrokerKey;
    const isSameBroker = Boolean(nextBrokerKey && previousBrokerKey === nextBrokerKey);
    const isActiveLoginScreen =
      currentFlow.form === 'login'
      && (currentFlow.screen === 'login' || (currentFlow.screen === 'choice' && currentFlow.variant === 'broker'));
    const hasManualLoginDraft = userEditedIdentityRef.current || userEditedPasswordRef.current;
    const retainLoginFields =
      isActiveLoginScreen
      && (isSameBroker || (currentFlow.context === context && hasManualLoginDraft));
    setBrokerConfig(null); setRegisteredAccount(null); setConfirmation(''); setRetryAt(0); setAmbiguous(false);
    setInvestorPassword('');
    if (!isSameBroker) {
      setOtpCode(''); setOtpRequired(false); setShowOtpField(false); setOtpErrorMessage('');
    }
    if (!retainLoginFields) {
      userEditedIdentityRef.current = false;
      userEditedPasswordRef.current = false;
      autoFilledLoginRef.current = '';
      setPassword(''); setName(''); setIdentity(''); setPhone('');
    }
    if (!context) return;
    setLocalError('');
  }, [context]);

  // Fetch the selected broker's public configuration (legal URLs, demo signup toggle,
  // and default demo currency/leverage/balance — merging demo-groups on local TCP setups).
  useEffect(() => {
    if (!context || !shouldFetchBrokerConfig) return;
    const controller = new AbortController();
    const isLocalTcp = context.apiBase.includes('127.0.0.1:18404');
    if (!isLocalTcp) {
      void publicBrokerFetch('/broker/config?broker_id=' + encodeURIComponent(context.brokerId), controller.signal).then(response => { if (!response.ok) throw new Error(); return response.json(); })
        .then(payload => { if (isPublicBrokerContextCurrent(context)) setBrokerConfig({ context, payload: payload?.data ?? payload }); }).catch(() => { });

      return () => controller.abort();
    }

    // Local TCP gateways publish demo leverage/currency/balance under a separate
    // demo-groups endpoint; fetch both endpoints together and merge the preferred demo group.
    void Promise.allSettled([
      publicBrokerFetch('/broker/config?broker_id=' + encodeURIComponent(context.brokerId), controller.signal)
        .then(response => { if (!response.ok) throw new Error(); return response.json(); })
        .then(payload => payload?.data ?? payload),
      publicBrokerFetch('/api/v1/public/demo-groups', controller.signal)
        .then(response => { if (!response.ok) throw new Error(); return response.json(); }),
    ]).then(([cfgRes, groupsRes]) => {
      if (!isPublicBrokerContextCurrent(context)) return;
      const baseCfg = cfgRes.status === 'fulfilled' && cfgRes.value && typeof cfgRes.value === 'object' ? cfgRes.value : {};
      const groupsPayload = groupsRes.status === 'fulfilled' ? groupsRes.value : null;
      const groups: Array<{ name?: unknown; leverage?: unknown; currency?: unknown; initial_balance?: unknown; default_balance?: unknown; balance?: unknown }> = Array.isArray(groupsPayload?.groups) ? groupsPayload.groups : [];
      const preferredGroup =
        groups.find(g => typeof g?.name === 'string' && /^demo[\\/].*std/i.test(g.name.trim())) ||
        groups.find(g => typeof g?.name === 'string' && /^demo[\\/]/i.test(g.name.trim())) ||
        groups.find(g => typeof g?.name === 'string' && /demo/i.test(g.name.trim())) ||
        groups.find(g => typeof g?.name === 'string' && g.name.trim().toLowerCase() !== 'live');

      const groupLeverage = Number(preferredGroup?.leverage);
      const groupBalance =
        Number(preferredGroup?.initial_balance ?? preferredGroup?.default_balance ?? preferredGroup?.balance) ||
        Number(baseCfg?.initial_balance ?? baseCfg?.demo_initial_balance ?? baseCfg?.default_balance) ||
        0;

      const groupCurrency =
        typeof preferredGroup?.currency === 'string' && preferredGroup.currency.trim()
          ? preferredGroup.currency.trim()
          : undefined;

      const mergedCfg = {
        ...baseCfg,
        ...(Number.isFinite(groupLeverage) && groupLeverage > 0 ? { default_leverage: groupLeverage } : {}),
        ...(Number.isFinite(groupBalance) && groupBalance > 0 ? { initial_balance: groupBalance } : {}),
        ...(groupCurrency ? { default_currency: groupCurrency } : {}),
      };

      if (Object.keys(mergedCfg).length > 0) setBrokerConfig({ context, payload: mergedCfg });
    }).catch(() => { });

    return () => controller.abort();
  }, [context, shouldFetchBrokerConfig]);

  // Pre-scrub any retired legacy SecureStore keys when the login/demo auth sheet opens
  // so iOS Keychain does not serialize 7 redundant SecItemDelete XPC calls on submit.
  useEffect(() => {
    if (flow.screen === 'login' || flow.screen === 'demo') {
      void clearLegacyAuthSessionCredentials().catch(() => undefined);
    }
  }, [flow.screen]);

  // For signed-out guests, fetch the public market catalog to seed the Quotes
  // watchlist and Chart symbol with active pairs; fall back to another broker on failure.
  useEffect(() => {
    if (!context || isLoggedIn || visible) return;
    const controller = new AbortController();
    void getOrrnnDemoPublicMarketCatalog(controller.signal).then(catalog => {
      if (!isPublicBrokerContextCurrent(context)) return;
      const preferences = useUserPreferences.getState();
      if (preferences.isLoggedIn) return;

      // Keep Chart on an actively quoted symbol (e.g. 24x7 crypto on weekends),
      // while preserving the default main symbols in the persisted watchlist so
      // Quotes automatically falls back to 24x7 crypto when main data is off
      // and restores main symbols as soon as the LP resumes.
      const quotedSet = new Set(
        Array.isArray(catalog.quotes)
          ? catalog.quotes
            .filter(row => row.has_quote !== false && (typeof row.bid === 'number' || typeof row.ask === 'number'))
            .map(row => String(row.symbol))
          : [],
      );

      const candidatePool = quotedSet.size ? catalog.symbols.filter(symbol => quotedSet.has(symbol)) : catalog.symbols;
      const preferredOrder = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'BTCUSD', 'ETHUSD', 'AUDUSD', 'EURJPY', 'GBPJPY', 'XAGUSD', 'US30'];
      const prioritizedPool = [
        ...preferredOrder.filter(symbol => candidatePool.includes(symbol)),
        ...candidatePool.filter(symbol => !preferredOrder.includes(symbol)),
      ];

      if (!candidatePool.includes(preferences.chartSymbol) && prioritizedPool[0]) {
        preferences.setChartSymbol(prioritizedPool[0]);
      }

      const defaultWatchlistPool = [
        ...preferredOrder.filter(symbol => catalog.symbols.includes(symbol)),
        ...catalog.symbols.filter(symbol => !preferredOrder.includes(symbol)),
      ];
      const saved = preferences.quoteSymbols.filter(symbol => catalog.symbols.includes(symbol));
      preferences.setQuoteSymbols(saved.length ? saved : defaultWatchlistPool.slice(0, 5)); preferences.setHasSetInitialSymbols(true);
    }).catch(() => {
      // Mark this broker's guest feed as failed and automatically try the next fallback broker.
      if (controller.signal.aborted || !isPublicBrokerContextCurrent(context) || useUserPreferences.getState().isLoggedIn) return;
      failedGuestBrokersRef.current.add(context.brokerId.trim().toLowerCase());
      const fallback = directory.data ? resolveStartupGuestBroker(directory.data.selectableServers, failedGuestBrokersRef.current) : null;
      if (fallback && fallback.broker_id !== context.brokerId) {
        void selectGuestBroker(fallback).catch(() => { });
      }
    });

    return () => controller.abort();
  }, [context, directory.data, isLoggedIn, visible]);

  // Clear expired rate-limit deadlines with one expiry timer instead of ticking
  // host state every second; the live seconds text lives in GuestAuthRetryText.
  useEffect(() => {
    if (!retryAt || !visible) return;
    const remainingMs = retryAt - Date.now();
    if (remainingMs <= 0) {
      setRetryAt(0);
      return;
    }
    const timer = setTimeout(() => {
      setRetryAt(0);
    }, remainingMs + 20);
    return () => clearTimeout(timer);
  }, [retryAt, visible]);

  const demoAllowed = isDemoRegistrationEnabled(config);

  // Pre-fill saved credentials for the active broker whenever the Login dialog opens
  // (including broker-variant login opened from Accounts -> + -> Brokers) or switches
  // brokers, without overwriting values the user has already typed.
  const isLoginFormOpen =
    flow.form === 'login'
    && (flow.screen === 'login' || (flow.screen === 'choice' && flow.variant === 'broker'));
  const activeLoginBrokerId = flow.context?.brokerId ?? context?.brokerId ?? '';
  useEffect(() => {
    if (!isLoginFormOpen || !activeLoginBrokerId) return;
    let cancelled = false;
    void resolveSavedCredentialsForBroker(activeLoginBrokerId).then((saved) => {
      if (cancelled || !saved) return;
      const latestFlow = getAuthFlowState();
      const latestIsLoginOpen =
        latestFlow.form === 'login'
        && (latestFlow.screen === 'login' || (latestFlow.screen === 'choice' && latestFlow.variant === 'broker'));
      if (!latestIsLoginOpen) return;
      const latestBrokerKey = (latestFlow.context?.brokerId ?? getPublicBrokerContext()?.brokerId ?? '').trim().toLowerCase();
      if (latestBrokerKey && latestBrokerKey !== activeLoginBrokerId.trim().toLowerCase()) return;

      const currentIdentity = identityValue.current.trim();
      const savedLoginTrimmed = saved.login.trim();
      if (!currentIdentity && !userEditedIdentityRef.current) {
        autoFilledLoginRef.current = savedLoginTrimmed;
        setIdentity(saved.login);
      }
      const identityMatchesSaved = !currentIdentity || currentIdentity === savedLoginTrimmed;
      if (identityMatchesSaved && !passwordValue.current && !userEditedPasswordRef.current) {
        autoFilledLoginRef.current = savedLoginTrimmed;
        setPassword(saved.password);
        setRemember(true);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [isLoginFormOpen, activeLoginBrokerId, savedAccountsHydrated, setIdentity, setPassword, setRemember]);

  // Invalidate per-(broker, login) SecureStore cache on broker switch, hydration
  // transition, form close, or login state change so saved credentials stay fresh.
  useEffect(() => {
    savedPasswordCacheRef.current.clear();
  }, [isLoginFormOpen, activeLoginBrokerId, savedAccountsHydrated, isLoggedIn]);

  // When the user types a previously saved account Login ID for the current broker,
  // automatically populate its saved password unless they have already edited the password field.
  // Debounced and cached per (broker, login) so rapid typing does not hit SecureStore per keystroke.
  useEffect(() => {
    if (!isLoginFormOpen || !activeLoginBrokerId) return;
    const trimmedLogin = identity.trim();
    if (!trimmedLogin || userEditedPasswordRef.current) return;
    if (autoFilledLoginRef.current === trimmedLogin && passwordValue.current) return;
    const cacheKey = `${activeLoginBrokerId.trim().toLowerCase()}::${trimmedLogin}`;
    const applySavedPassword = (savedPass: string | null) => {
      if (userEditedPasswordRef.current) return;
      if (identityValue.current.trim() !== trimmedLogin) return;
      if (!savedPass) {
        if (autoFilledLoginRef.current && autoFilledLoginRef.current !== trimmedLogin) {
          autoFilledLoginRef.current = '';
          setPassword('');
        }
        return;
      }
      autoFilledLoginRef.current = trimmedLogin;
      if (passwordValue.current === savedPass) return;
      setPassword(savedPass);
      setRemember(true);
    };
    if (savedPasswordCacheRef.current.has(cacheKey)) {
      const cached = savedPasswordCacheRef.current.get(cacheKey) ?? null;
      if (cached || savedAccountsHydrated) {
        applySavedPassword(cached);
        return;
      }
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled || userEditedPasswordRef.current) return;
      if (identityValue.current.trim() !== trimmedLogin) return;
      void getSavedAccountPassword(activeLoginBrokerId, trimmedLogin).then((savedPass) => {
        if (savedPass || savedAccountsHydrated) {
          savedPasswordCacheRef.current.set(cacheKey, savedPass ?? null);
        }
        if (cancelled) return;
        applySavedPassword(savedPass ?? null);
      }).catch(() => undefined);
    }, SAVED_PASSWORD_LOOKUP_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isLoginFormOpen, activeLoginBrokerId, identity, savedAccountsHydrated, setPassword, setRemember]);

  // Dismiss the auth dialog, clear form inputs, and roll back any incomplete session.
  const close = () => {
    const committed = committedNamespace.current;
    dismissAuthFlow(); setIdentity(''); setPassword(''); setConfirmation('');
    setInvestorPassword('');
    userEditedIdentityRef.current = false;
    userEditedPasswordRef.current = false;
    cancelBrokerSessionCommitAuthorization(authorization.current);
    committedNamespace.current = null;

    // Cancel only the incomplete session owned by this form. Opening or
    // cancelling a broker login must leave a previous account signed in.
    if (committed && captureActiveBrokerSession()?.session.cacheNamespace === committed) void logoutBrokerSession();
  };

  const submit = async () => {
    // Submits either Login or Demo Registration, commits the authenticated session,
    // hydrates account rules/symbols, and routes to Quotes or a pre-filled Order Ticket.
    // Prevent duplicate submits, respect rate-limit cooldowns, and ensure demo signup is allowed.
    const currentFlow = getAuthFlowState();
    if (submitting.current || ['submitting', 'hydrating'].includes(currentFlow.screen) || retryAt > Date.now() && rateForm === currentFlow.form || ambiguous && currentFlow.form === 'demo' || !currentFlow.context || currentFlow.form === 'demo' && !demoAllowed) return;
    let body: string | Record<string, unknown>;
    if (currentFlow.form === 'demo' && !demoBrokerOptions.some(broker => broker.brokerId === currentFlow.context?.brokerId && broker.server)) {
      setLocalError('Choose an available broker from the broker list.'); return;
    }

    // Build and validate the request payload using immediate input refs.
    if (currentFlow.form === 'login' && otpRequired && !otpCodeValue.current.trim()) {
      const challengePrompt = 'Enter the 6-digit verification code from your authenticator app or a 12-character recovery code.';
      setOtpErrorMessage(challengePrompt);
      return;
    }
    try { body = currentFlow.form === 'demo' ? demoRegistrationBody({ name: nameValue.current, email: identityValue.current, phone: phoneValue.current, investorPassword: investorPasswordValue.current, password: passwordValue.current, confirmation: confirmationValue.current }, currentFlow.context.brokerId) : loginRequestBody(identityValue.current, passwordValue.current, currentFlow.context.brokerId, otpCodeValue.current); }
    catch (error) { setLocalError((error as Error).message); return; }

    // Transition the auth flow into "submitting" and lock a unique attempt token.
    const operation = beginAuthSubmission(); if (!operation) return;
    const attempt = operation.state.attempt; const selected = operation.state.context!;
    submitting.current = attempt; setLocalError('');
    if (operation.state.form === 'login') setOtpErrorMessage('');
    authorization.current = authorizeBrokerSessionCommit();
    const submittedPassword = passwordValue.current; const submittedRemember = rememberValue.current;
    const authStartedAt = Date.now();
    try {
      // 1) Authenticate with the broker's login or demo-registration endpoint
      // immediately before dismissing the keyboard so iOS starts the network RTT on Frame 0.
      const authRequestPromise = authenticateGuest(selected, operation.state.form === 'demo' ? 'register' : 'login', body, operation.signal);
      scheduleGuestAuthKeyboardDismiss();
      const session = await authRequestPromise;
      if (__DEV__) console.info('[AuthTiming] authentication response', Date.now() - authStartedAt);
      if (!isAuthAttemptCurrent(attempt)) return;
      if (operation.state.form === 'demo') setRegisteredAccount({ attempt, metadata: session.metadata });
      setAuthProgress(attempt, 'hydrating');
      let hydration: ReturnType<typeof bootstrapApp> | undefined;
      let didNavigate = false;

      // 2) Commit the authenticated broker session into app state and kick off hydration.
      const sessionRawGroup = session.rawGroup;
      const committedAccountType =
        session.accountType && session.accountType !== 'unknown'
          ? session.accountType
          : operation.state.form === 'demo'
            ? 'demo'
            : 'unknown';
      const committedAccountEnvironmentSource =
        session.accountType && session.accountType !== 'unknown'
          ? (session.accountEnvironmentSource ?? 'unknown')
          : operation.state.form === 'demo'
            ? 'demo-registration'
            : 'unknown';
      const capture = await commitBrokerSession({
        verifiedContext: selected,
        session: { ...selected.endpoints, accountLogin: session.accountLogin, investor: session.investor },
        credentials: { accessToken: session.accessToken, refreshToken: session.refreshToken, expiresAt: session.expiresAt },
        account: {
          name: String(session.metadata.name || name.trim() || 'Trader'),
          serverName: String(session.metadata.server || selected.name),
          accountType: committedAccountType,
          accountEnvironmentSource: committedAccountEnvironmentSource,
        },
        isCurrent: () => isAuthAttemptCurrent(attempt),
        onActivated: active => {
          if (!isAuthAttemptCurrent(attempt)) return;
          committedNamespace.current = active.session.cacheNamespace;

          // Persists the authenticated account entry and saved password once per committed login.
          // Scheduled independently of `isAuthAttemptCurrent` once ordinary login finishes so
          // post-navigation broker-context reconciliation can never drop saved credentials.
          let didPersistCredentials = false;
          const persistAuthenticatedCredentials = () => {
            if (didPersistCredentials) return;
            didPersistCredentials = true;
            const savedServerUrl = toBrokerServiceRoot(selected.endpoints.apiBase) || selected.endpoints.apiBase;
            const savedPresentation = resolveLoginBrokerPresentation(directory.data, selected);
            const shouldSavePassword = operation.state.form === 'demo' || submittedRemember;
            useSavedAccounts.getState().upsertAccount({
              login: String(session.accountLogin),
              name: String(session.metadata.name || name.trim() || `Account ${session.accountLogin}`),
              brokerId: selected.brokerId,
              server: String(session.metadata.server || selected.name || selected.brokerId),
              serverUrl: savedServerUrl,
              logoUrl: savedPresentation.logoUrl,
              accountType: committedAccountType,
              accountEnvironmentSource: committedAccountEnvironmentSource,
              ...(sessionRawGroup ? { rawGroup: sessionRawGroup } : {}),
              lastUsedAt: Date.now(),
              hasCredentials: shouldSavePassword,
            });
            if (operation.state.form === 'login') {
              const passwordWrite = submittedRemember
                ? Promise.all([
                  setSavedAccountPassword(selected.brokerId, session.accountLogin, submittedPassword),
                  saveSavedLoginCredentials(
                    {
                      broker: selected.brokerId,
                      server_url: savedServerUrl,
                      logo_url: savedPresentation.logoUrl,
                      login: String(session.accountLogin),
                      pass: submittedPassword,
                    },
                    { getItem: getSecureItemAsync, setItem: setSecureItemAsync },
                  ),
                ])
                : Promise.all([
                  removeSavedAccountPassword(selected.brokerId, session.accountLogin),
                  clearSavedLoginPassword(selected.brokerId, String(session.accountLogin), {
                    getItem: (key) => getSecureItemAsync(key),
                    setItem: setSecureItemAsync,
                  }),
                ]);

              void passwordWrite.catch(() => undefined);
            } else if (operation.state.form === 'demo') {
              void Promise.all([
                setSavedAccountPassword(selected.brokerId, session.accountLogin, submittedPassword),
                saveSavedLoginCredentials(
                  {
                    broker: selected.brokerId,
                    server_url: savedServerUrl,
                    logo_url: savedPresentation.logoUrl,
                    login: String(session.accountLogin),
                    pass: submittedPassword,
                  },
                  { getItem: getSecureItemAsync, setItem: setSecureItemAsync },
                ),
              ]).catch(() => undefined);
            }
          };

          // Always enqueue saved-account & password persistence immediately upon session
          // activation (covering normal login, demo signup, and pending Buy/Sell handoffs)
          // so a concurrent directory refresh or rapid OTA reload can never drop credentials.
          persistAuthenticatedCredentials();

          // Finish the ordinary login in this same activation turn. Waiting
          // for the coordinator Promise first permits a full intermediate
          // authenticated render underneath the still-visible login dialog.
          if (completeAuthenticatedLogin(attempt)) {
            didNavigate = true;
            committedNamespace.current = null; setIdentity(''); setPhone(''); setPassword(''); setConfirmation('');
            setInvestorPassword('');
            resetOtpChallengeState();
            userEditedIdentityRef.current = false;
            userEditedPasswordRef.current = false;
            autoFilledLoginRef.current = '';
            hideBrokersLaunch();
            router.dismissTo('/(tabs)/quotes');
            if (__DEV__) console.info('[AuthTiming] dashboard navigation', Date.now() - authStartedAt);
          }

          // Launch background hydration (profile, balances, symbols) and optional password save.
          const startSessionWork = () => {
            if (!isAuthAttemptCurrent(attempt) || captureActiveBrokerSession()?.session.cacheNamespace !== active.session.cacheNamespace) return;
            hydration = Promise.resolve().then(() => bootstrapApp({ accountLogin: session.accountLogin, expectedProvenance: getActiveBrokerSessionProvenance(active.session), waitFor: 'trading' }));

            // Pending Buy/Sell still waits for verified account/policy/catalog.
            // Plain Login lets the destination paint before sockets, requests
            // and optional saved-password writes compete for its first frame.
            void hydration.catch(() => undefined);
            persistAuthenticatedCredentials();
          };

          if (didNavigate) scheduleAfterVisualFrame(startSessionWork);
          else startSessionWork();
        },
      }, authorization.current);

      if (didNavigate) return;
      if (!isAuthAttemptCurrent(attempt)) {
        // A cancelled response must never sign out a newer account/login.
        if (captureActiveBrokerSession()?.session.cacheNamespace === capture.session.cacheNamespace) await logoutBrokerSession();
        return;
      }

      // 3) For demo signup or Buy/Sell draft handoff, verify trading policy and
      // authorized symbols before navigating to Quotes or the pre-filled Order Ticket.
      committedNamespace.current = capture.session.cacheNamespace;
      const hydrated = await (hydration ?? bootstrapApp({ accountLogin: session.accountLogin, expectedProvenance: getActiveBrokerSessionProvenance(capture.session), waitFor: 'trading' }));
      if (!isAuthAttemptCurrent(attempt)) return;
      if (!acceptTradingHydration(capture.session.cacheNamespace, hydrated.me, hydrated.accounts, hydrated.instruments)) throw new Error('Account policy or authorized symbols could not be loaded. Trading remains disabled.');
      const investor = captureActiveBrokerSession()?.session.investor === true;
      const intent = completeAuthenticatedFlow(attempt, true, investor);
      if (__DEV__) console.info('[AuthTiming] authentication ready', Date.now() - authStartedAt);
      committedNamespace.current = null; setIdentity(''); setPhone(''); setPassword(''); setConfirmation('');
      setInvestorPassword('');
      if (operation.state.form === 'login') resetOtpChallengeState();
      userEditedIdentityRef.current = false;
      userEditedPasswordRef.current = false;
      hideBrokersLaunch();
      if (intent?.symbol && intent.side && !investor) {
        const symbols = extractMarketSymbols(hydrated.instruments);
        const equivalent = symbols.filter(symbol => normalizeSymbol(symbol) === normalizeSymbol(intent.symbol!));
        const authorizedSymbol = symbols.includes(intent.symbol) ? intent.symbol : equivalent.length === 1 ? equivalent[0] : null;
        if (!authorizedSymbol) { router.dismissTo('/(tabs)/quotes'); return; }
        if (intent.volume) useUserPreferences.getState().setTradeVolume(intent.volume);
        router.replace({ pathname: '/trade/order-ticket', params: { symbol: authorizedSymbol, side: intent.side, origin: intent.origin ?? 'trade' } });
      } else router.dismissTo('/(tabs)/quotes');
    } catch (error) {
      // Record rate-limit deadlines and ambiguous demo errors so the user sees actionable guidance.
      if (!isAuthAttemptCurrent(attempt)) return;
      if (error instanceof GuestAuthError) { setRetryAt(error.retryAt); setRateForm(operation.state.form); setAmbiguous(error.ambiguous); }
      if (operation.state.form === 'login' && isGuestLoginOtpChallengeError(error)) {
        const rawChallengeMessage =
          error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
            ? (error as { message: string }).message.trim()
            : '';
        const challengeMessage =
          rawChallengeMessage ||
          'Two-factor authentication code is required. Enter your authenticator or recovery code and tap Login again.';
        setOtpRequired(true);
        setShowOtpField(true);
        setOtpErrorMessage(challengeMessage);
        setAuthProgress(attempt, 'recoverable-error', '');
        return;
      }
      setAuthProgress(attempt, 'recoverable-error', error instanceof Error ? error.message : 'Authentication could not be completed.');
    } finally { if (submitting.current === attempt) submitting.current = null; }
  };

  const changeBroker = () => {
    // Opens the searchable broker switcher sheet while pausing the active auth form.
    if (!beginAuthBrokerSelection()) return;
    Keyboard.dismiss();
    brokerPickerRequest.current += 1;
    setBrokerPickerVisible(true);
    setLocalError('');
  };

  // Closes the broker switcher sheet without changing the selected broker.
  const closeBrokerPicker = () => {
    if (brokerPickerRequest.current !== pickerRequest) return;
    brokerPickerRequest.current += 1;
    setBrokerPickerVisible(false);
    cancelAuthBrokerSelection();
    setLocalError('');
  };

  // Stable ref-backed callbacks so memoized child screens do not re-render when
  // unrelated host state updates.
  const closeRef = useRef(close);
  closeRef.current = close;
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const changeBrokerRef = useRef(changeBroker);
  changeBrokerRef.current = changeBroker;

  const handleBack = useCallback(() => closeRef.current(), []);
  const handleChangeBroker = useCallback(() => changeBrokerRef.current(), []);
  const handleDemoSubmit = useCallback(() => { void submitRef.current(); }, []);
  const handleLoginSubmit = useCallback(() => {
    if (getAuthFlowState().screen === 'choice') showAuthForm('login');
    void submitRef.current();
  }, []);
  const handleSwitchToLogin = useCallback(() => {
    setIdentity(''); setPassword(''); setInvestorPassword('');
    resetOtpChallengeState();
    userEditedIdentityRef.current = false; userEditedPasswordRef.current = false;
    showAuthForm('login'); setAmbiguous(false); setLocalError('');
  }, [setIdentity, setPassword, setInvestorPassword, resetOtpChallengeState]);
  const handleChooseLogin = useCallback(() => {
    showAuthForm('login');
    setLocalError('');
  }, []);
  const handleShowDemo = useCallback(() => {
    showAuthForm('demo');
    setLocalError('');
  }, []);
  const handleLoginIdentityChange = useCallback((next: string) => {
    userEditedIdentityRef.current = true;
    if (next.trim() !== identityValue.current.trim()) {
      userEditedPasswordRef.current = false;
      resetOtpChallengeState();
    }
    setIdentity(next);
  }, [identityValue, setIdentity, resetOtpChallengeState]);
  const handleLoginPasswordChange = useCallback((next: string) => {
    userEditedPasswordRef.current = next.length > 0;
    setPassword(next);
  }, [setPassword]);
  const handleLoginOtpCodeChange = useCallback((next: string) => {
    setOtpCode(next);
    setOtpErrorMessage('');
    setLocalError('');
  }, [setOtpCode]);
  const handleShowOtpFieldChange = useCallback((nextVisible: boolean) => {
    setShowOtpField(nextVisible);
    if (!nextVisible) {
      setOtpCode('');
      setOtpErrorMessage('');
    }
  }, [setOtpCode]);
  const handleSelectGuestBroker = useCallback((row: Parameters<typeof selectGuestBroker>[0]) => {
    const attempt = flow.attempt;
    if (!isAuthAttemptCurrent(attempt)) return;
    failedGuestBrokersRef.current.delete(row.broker_id.trim().toLowerCase());
    void selectGuestBroker(row).catch(error => {
      if (isAuthAttemptCurrent(attempt)) setLocalError(error instanceof Error ? error.message : 'Broker selection could not be completed.');
    });
  }, [flow.attempt]);

  // Switches the origin broker directly from inside the Demo Account signup form.
  const selectDemoBroker = useCallback((id: string) => {
    const current = getAuthFlowState();
    if (current.form !== 'demo' || ['submitting', 'hydrating'].includes(current.screen)) return;
    const broker = demoBrokerOptions.find(option => option.brokerId === id);
    if (!broker?.server || current.context?.brokerId === id) return;
    const entryPath = previousPath.current;
    void selectGuestBroker(broker.server).then(selected => {
      if (selected && previousPath.current === entryPath && getAuthFlowState().screen === 'guest') openAuthFlow(undefined, 'demo');
    }).catch(error => setLocalError(error instanceof Error ? error.message : 'Broker selection could not be completed.'));
  }, [demoBrokerOptions]);

  // Directory labels do not change as credentials are typed or a countdown
  // ticks. Keep their normalization/sort work off those input renders.
  // Shared with the pre-built Login launch copy, which must show the same values.
  const loginBroker = useMemo(() => resolveLoginBrokerPresentation(directory.data, flow.context), [directory.data, flow.context]);

  // Build rows for the searchable "Select Broker" bottom sheet only while it is
  // open so tapping a broker row to enter LoginAccountScreen does zero O(N^2)
  // picker-row work on Frame 0.
  const brokerPickerActions = useMemo(() => {
    if (!brokerPickerVisible) return EMPTY_BROKER_PICKER_ACTIONS;
    const servers = directory.data?.selectableServers ?? [];
    if (!servers.length) return [{
      label: directory.isFetching ? 'Loading brokers...' : 'Retry broker list',
      disabled: directory.isFetching,
      onPress: () => { void directory.refetch(); },
    }];

    const rows = buildBrokerDirectoryRows(directory.data?.entries);

    return servers.map(server => ({
      label: server.broker_name,
      subtitle: rows.find(row => row.brokerId === server.broker_id && row.serverUrl === server.server_url)?.server || server.broker_id,
      selected: context?.brokerId === server.broker_id && context.apiBase === server.market_api_url,
      onPress: () => {
        if (!brokerPickerVisible || brokerPickerRequest.current !== pickerRequest) return;
        failedGuestBrokersRef.current.delete(server.broker_id.trim().toLowerCase());
        closeBrokerPicker();
        if (!beginAuthBrokerSelection()) return;
        const attempt = getAuthFlowState().attempt;
        void selectGuestBroker(server).catch(error => {
          if (!isAuthAttemptCurrent(attempt)) return;
          cancelAuthBrokerSelection();
          setLocalError(error instanceof Error ? error.message : 'Broker selection could not be completed.');
        });
      },
    }));
  }, [directory.data, directory.isFetching, directory.refetch, context, brokerPickerVisible, pickerRequest]);

  // Prepare pending order-draft summary text and demo policy display values
  // (currency, leverage, starting virtual balance) for both the live dialog and launch cover.
  const explanation = flow.intent ? `${flow.intent.side?.toUpperCase()} ${flow.intent.symbol} · ${flow.intent.volume} lots. After authentication, you will review an order draft. The order will not be sent automatically.` : undefined;
  const activeRegisteredMeta = registeredAccount?.attempt === flow.attempt ? registeredAccount.metadata : undefined;
  const demoPolicy = useMemo(
    () => resolveDemoAccountPolicy(config, flow.context?.name ?? '', activeRegisteredMeta),
    [config, flow.context?.name, activeRegisteredMeta],
  );

  // Extracts a strictly positive finite starting balance from broker metadata or config.
  const resolvePositiveBalance = (val: unknown): number | undefined => {
    if (typeof val !== 'number' && typeof val !== 'string') return undefined;
    if (typeof val === 'string' && !val.trim()) return undefined;
    const n = Number(val);

    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  // Picks the demo account currency from server registration metadata first, then broker defaults.
  const resolveCurrency = (meta?: Record<string, unknown>, cfg?: any): string | undefined => {
    const m = typeof meta?.currency === 'string' ? meta.currency.trim() : '';
    if (m) return m;
    const c = typeof cfg?.default_currency === 'string'
      ? cfg.default_currency.trim()
      : typeof cfg?.currency === 'string'
        ? cfg.currency.trim()
        : Array.isArray(cfg?.supported_currencies) && typeof cfg.supported_currencies[0] === 'string'
          ? cfg.supported_currencies[0].trim()
          : '';

    return c || undefined;
  };

  const dialogInitialBalance = resolvePositiveBalance(activeRegisteredMeta ? activeRegisteredMeta.balance : (config?.initial_balance ?? config?.demo_initial_balance ?? config?.default_balance));
  const dialogCurrency = resolveCurrency(activeRegisteredMeta, config);
  const isTradeChoicePopup = flow.screen === 'choice' && flow.variant === 'login';
  const retryActive = retryAt > Date.now();
  const demoRetryMessage = useMemo(
    () => (retryActive && rateForm === 'demo' ? <GuestAuthRetryText retryAt={retryAt} /> : undefined),
    [retryActive, rateForm, retryAt],
  );
  const loginRetryMessage = useMemo(
    () => (retryActive && rateForm === 'login' ? <GuestAuthRetryText retryAt={retryAt} /> : undefined),
    [retryActive, rateForm, retryAt],
  );
  const safeAreaProviderStyle = useMemo(
    () => ({ flex: 1, backgroundColor: isTradeChoicePopup ? 'transparent' : T.bg }),
    [isTradeChoicePopup, T.bg],
  );
  const guestModalOpen = brokerPickerVisible || (visible && (Boolean(context) || flow.screen === 'select-broker'));

  // Imperatively sync status bar icon contrast onto Android's Modal Dialog window after attach
  // so Light Mode Login/Demo modals never render white-on-white status bar icons.
  const syncModalStatusBar = useCallback(() => {
    const barStyle = isDarkModalBackground(T.bg) ? 'light-content' : 'dark-content';
    StatusBar?.setBarStyle?.(barStyle);
  }, [T.bg]);

  const handleModalShow = useCallback(() => {
    releaseLaunchCoversAfterPresented();
    syncModalStatusBar();
    if (typeof globalThis.requestAnimationFrame === 'function') {
      globalThis.requestAnimationFrame(() => {
        syncModalStatusBar();
      });
    }
    const scheduleTimer = (globalThis as { setTimeout?: typeof setTimeout }).setTimeout;
    if (typeof scheduleTimer === 'function') {
      scheduleTimer(syncModalStatusBar, 80);
    }
  }, [syncModalStatusBar]);

  useEffect(() => {
    if (!guestModalOpen) return;
    syncModalStatusBar();
    const scheduleTimer = (globalThis as { setTimeout?: typeof setTimeout }).setTimeout;
    const cancelTimer = (globalThis as { clearTimeout?: typeof clearTimeout }).clearTimeout;
    if (typeof scheduleTimer !== 'function') return;
    const timer = scheduleTimer(syncModalStatusBar, 80);
    return () => {
      if (typeof cancelTimer === 'function') cancelTimer(timer);
    };
  }, [guestModalOpen, syncModalStatusBar]);

  const handleModalRequestClose = useCallback(() => {
    if (brokerPickerVisible) {
      closeBrokerPicker();
      return;
    }
    if (typeof dismissTopmostOpenActionSheet === 'function' && dismissTopmostOpenActionSheet()) {
      return;
    }
    close();
  }, [brokerPickerVisible, close, closeBrokerPicker]);

  // Mount the native <Modal> only while open so zero hidden screen clones or
  // dormant root RCTModalHostView instances sit in idle RAM during normal usage.
  if (!guestModalOpen) {
    return null;
  }

  return (
    /* A constant animation type keeps one native dialog through choice,
       Login, Demo and broker changes, avoiding competing iOS presentations. */
    <Modal visible={brokerPickerVisible || visible && (Boolean(context) || flow.screen === 'select-broker')} animationType="none" onRequestClose={handleModalRequestClose} transparent presentationStyle="overFullScreen" statusBarTranslucent navigationBarTranslucent hardwareAccelerated supportedOrientations={GUEST_MODAL_ORIENTATIONS}
      onShow={handleModalShow}>
        {/* This native modal extends behind system bars; seed initialMetrics so Frame 0 never collapses bottom insets. */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics} style={safeAreaProviderStyle}>
          {flow.screen === 'select-broker' && !flow.context ? <GuestBrokerPicker onBack={handleBack} selectionError={localError}
            onSelectBroker={handleSelectGuestBroker} /> : visible && context ? flow.form === 'demo' && flow.screen !== 'choice' ? <DemoAccountScreen
              key={flow.context?.cacheNamespace}
              name={name} email={identity} phone={phone} investorPassword={investorPassword} password={password} confirmation={confirmation}
              onNameChange={setName} onEmailChange={setIdentity} onPhoneChange={setPhone} onPasswordChange={setPassword} onConfirmationChange={setConfirmation}
              onInvestorPasswordChange={setInvestorPassword}
              brokerName={selectedDemoBroker?.name ?? ''} leverage={demoPolicy.leverage} initialBalance={dialogInitialBalance} currency={dialogCurrency} explanation={explanation}
              brokerId={flow.context?.brokerId ?? ''} brokerOptions={demoBrokerOptions} onSelectBroker={selectDemoBroker}
              error={localError || flow.error || (directory.data && !selectedDemoBroker?.server ? 'Choose an available broker from the broker list.' : !demoAllowed ? 'Demo signup is disabled. Login and guest browsing are available.' : '')}
              retryMessage={demoRetryMessage}
              busy={busy} hydrating={flow.screen === 'hydrating'} disabled={busy || (retryActive && rateForm === 'demo') || !demoAllowed || ambiguous || !selectedDemoBroker?.server}
              termsUrl={config?.terms_url ?? config?.legal?.terms_url} privacyUrl={config?.privacy_url ?? config?.legal?.privacy_url} recoveryUrl={config?.recovery_url}
              onSubmit={handleDemoSubmit} onBack={handleBack}
              onLogin={handleSwitchToLogin}
              onChangeBroker={handleChangeBroker}
            /> : <LoginAccountScreen
              key="login" variant={loginVariant.current}
              choicePopup={isTradeChoicePopup}
              onChooseLogin={handleChooseLogin}
              brokerId={loginBroker.brokerId} brokerName={loginBroker.brokerName}
              serverName={loginBroker.serverName} logoUrl={loginBroker.logoUrl}
              identity={identity} password={password} remember={remember}
              otpCode={otpCode} showOtpField={showOtpField} otpRequired={otpRequired} otpError={otpErrorMessage}
              onIdentityChange={handleLoginIdentityChange}
              onPasswordChange={handleLoginPasswordChange}
              onOtpCodeChange={handleLoginOtpCodeChange}
              onShowOtpFieldChange={handleShowOtpFieldChange}
              onRememberChange={setRemember}
              explanation={explanation} error={localError || flow.error} recoveryUrl={config?.recovery_url}
              retryMessage={loginRetryMessage}
              busy={busy} hydrating={flow.screen === 'hydrating'} disabled={busy || (retryActive && rateForm === 'login')} demoAllowed={demoAllowed}
              onSubmit={handleLoginSubmit}
              onDemo={handleShowDemo} onBack={handleBack} onChangeBroker={handleChangeBroker}
            /> : null}
          <ActionSheet visible={brokerPickerVisible} onClose={closeBrokerPicker} title="Select Broker"
            actions={brokerPickerActions} searchable searchPlaceholder="Search brokers..." detent="large"
            instantOpen entryMotion="instant" immediateHostHideOnClose runActionAfterClose={false} />
        </SafeAreaProvider>
      </Modal>
  );
}
