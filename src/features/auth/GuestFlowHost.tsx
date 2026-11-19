import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Modal } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { useBrokerDirectory } from '../../query/broker';
import { useUserPreferences } from '../../state/userPreferences';
import { useTheme } from '../../ui/theme/useTheme';
import { createPublicBrokerContext, getPublicBrokerContext, setPublicBrokerContext, subscribePublicBrokerContext, publicBrokerFetch, isPublicBrokerContextCurrent } from '../../state/publicBrokerContext';
import { captureActiveBrokerSession, getActiveBrokerSessionProvenance } from '../../state/activeBrokerSession';
import { getAuthFlowState, subscribeAuthFlow, dismissAuthFlow, showAuthForm, beginAuthBrokerSelection, cancelAuthBrokerSelection, beginAuthSubmission, isAuthAttemptCurrent, setAuthProgress, completeAuthenticatedLogin, completeAuthenticatedFlow, retainAuthEntryHandoff, openAuthFlow, completeDeferredAuthEntry } from '../trade/authFlowState';
import { authenticateGuest, demoRegistrationBody, GuestAuthError, loginRequestBody, isDemoRegistrationEnabled } from '../../api/guestAuthentication';
import { authorizeBrokerSessionCommit, cancelBrokerSessionCommitAuthorization, commitBrokerSession, logoutBrokerSession } from '../../services/brokerSessionCoordinator';
import { selectGuestBroker } from '../../services/selectGuestBroker';
import { bootstrapApp } from '../../services/bootstrapApp';
import { acceptTradingHydration } from '../../services/tradingAccess';
import { getOrrnnDemoPublicMarketCatalog } from '../../api/orrnnDemoPublicMarket';
import type { BrokerSessionCommitAuthorization } from '../../services/brokerSessionCoordinator';
import { extractMarketSymbols } from '../../domain/marketSymbols';
import { normalizeSymbol } from '../../domain/symbols';
import { DemoAccountScreen } from './DemoAccountScreen';
import { DemoAccountLaunchCover } from './DemoAccountLaunchCover';
import { releaseDemoAccountLaunchCoverAfterPresented } from './demoAccountLaunchCoverController';
import { LoginAccountLaunchCover } from './LoginAccountLaunchCover';
import { releaseLoginAccountLaunchCoverAfterPresented } from './loginAccountLaunchCoverController';
import { resolveLoginBrokerPresentation } from './loginBrokerPresentation';
import { LoginAccountScreen } from './LoginAccountScreen';
import { GuestBrokerPicker } from '../settings/BrokersScreen/BrokersScreen';
import { buildBrokerDirectoryRows } from '../settings/BrokersScreen/brokerDirectoryRows';
import { setSavedAccountPassword, removeSavedAccountPassword } from '../../state/savedAccounts';
import { scheduleAuthRetryCountdown } from './authRetryCountdown';
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';
import { resolveDemoAccountPolicy } from './demoAccountPolicy';
import type { PublicBrokerContext } from '../../state/publicBrokerContext';
import { getDemoBrokerOptions } from './demoBrokerOptions';
import { resolveStartupGuestBroker } from './startupGuestBroker';
import { hideBrokersLaunch } from '../settings/brokersLaunchController';
import { ActionSheet } from '../../ui/components/ActionSheet';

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

export function GuestFlowHost() {
  const T = useTheme();
  const pathname = usePathname();
  const previousPath = useRef(pathname);
  const flow = useSyncExternalStore(subscribeAuthFlow, getAuthFlowState, getAuthFlowState);
  const context = useSyncExternalStore(subscribePublicBrokerContext, getPublicBrokerContext, getPublicBrokerContext);
  const brokerId = useUserPreferences(state => state.brokerId);
  const isLoggedIn = useUserPreferences(state => state.isLoggedIn);
  const directory = useBrokerDirectory();
  const demoBrokerOptions = useMemo(() => getDemoBrokerOptions(directory.data), [directory.data]);
  const selectedDemoBroker = demoBrokerOptions.find(broker => broker.brokerId === flow.context?.brokerId);
  const [name, setName, nameValue] = useImmediateField(''); const [identity, setIdentity, identityValue] = useImmediateField('');
  const [password, setPassword, passwordValue] = useImmediateField(''); const [confirmation, setConfirmation, confirmationValue] = useImmediateField('');
  const [investorPassword, setInvestorPassword, investorPasswordValue] = useImmediateField('');
  const [brokerConfig, setBrokerConfig] = useState<{ context: PublicBrokerContext; payload: any } | null>(null);
  const config = brokerConfig?.context === context ? brokerConfig.payload : null;
  const [registeredAccount, setRegisteredAccount] = useState<{ attempt: number; metadata: Record<string, unknown> } | null>(null);
  const [localError, setLocalError] = useState('');
  const [brokerPickerVisible, setBrokerPickerVisible] = useState(false);
  const brokerPickerRequest = useRef(0);
  const pickerRequest = brokerPickerRequest.current;
  const startupBrokerSelectionAttempted = useRef(false);
  const failedGuestBrokersRef = useRef(new Set<string>());
  const [retryAt, setRetryAt] = useState(0); const [now, setNow] = useState(Date.now());
  const [rateForm, setRateForm] = useState<'login' | 'demo'>('demo');
  const [ambiguous, setAmbiguous] = useState(false);
  const [remember, setRemember, rememberValue] = useImmediateField(true);
  const loginVariant = useRef<'login' | 'broker'>('login');
  if (flow.screen === 'choice') loginVariant.current = flow.variant ?? 'broker';
  else if (flow.screen === 'guest' || flow.screen === 'ready') loginVariant.current = 'login';

  const authorization = useRef<BrokerSessionCommitAuthorization | null>(null);
  const committedNamespace = useRef<string | null>(null);
  const submitting = useRef<number | null>(null);
  const busy = flow.screen === 'submitting' || flow.screen === 'hydrating';
  const visible = !['guest', 'ready'].includes(flow.screen);
  useEffect(() => subscribeAuthFlow(() => {
    if (getAuthFlowState().screen !== 'guest') return;
    brokerPickerRequest.current += 1;
    setBrokerPickerVisible(false);
    cancelBrokerSessionCommitAuthorization(authorization.current);
    authorization.current = null;
    committedNamespace.current = null;
    submitting.current = null;
    setName(''); setIdentity(''); setPassword(''); setConfirmation('');
    setInvestorPassword('');
    setLocalError(''); setAmbiguous(false);
    setRegisteredAccount(null);
  }), []);

  useEffect(() => () => { brokerPickerRequest.current += 1; cancelBrokerSessionCommitAuthorization(authorization.current); dismissAuthFlow(); }, []);
  useEffect(() => {
    const previous = previousPath.current; previousPath.current = pathname;
    if (previous !== pathname) { brokerPickerRequest.current += 1; setBrokerPickerVisible(false); }
    if (completeDeferredAuthEntry(pathname)) return;
    if (previous === pathname || ['guest', 'ready'].includes(getAuthFlowState().screen)) return;

    // Child entry effects can open the modal before this route effect runs.
    // Keep both steps of that owned handoff; unrelated navigation still cancels.
    if (retainAuthEntryHandoff(pathname)) return;
    const committed = committedNamespace.current;
    dismissAuthFlow(); cancelBrokerSessionCommitAuthorization(authorization.current);
    if (committed && captureActiveBrokerSession()?.session.cacheNamespace === committed) void logoutBrokerSession();
  }, [pathname]);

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

    const candidates = isAutoSelectedDeadGuestBroker
      ? []
      : directory.data.selectableServers.filter(row => row.broker_id === targetBrokerId);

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
      if (context?.brokerId === verified.brokerId && context.configVersion === verified.configVersion && context.apiBase === verified.apiBase && context.extendedApiBase === verified.extendedApiBase && context.feedWsBase === verified.feedWsBase && context.feedBrokerId === verified.feedBrokerId && context.feedStatusUrl === verified.feedStatusUrl && context.endpoints.tradeWsBase === verified.endpoints.tradeWsBase && context.endpoints.servicesDomain === verified.endpoints.servicesDomain) return;
      setPublicBrokerContext(selected);
    } catch (error) { setPublicBrokerContext(null); setLocalError(error instanceof Error ? error.message : 'Invalid broker configuration.'); }
  }, [directory.data, brokerId, context, isLoggedIn, visible, brokerPickerVisible]);

  const shouldFetchBrokerConfig = Boolean(context);
  useEffect(() => {
    const currentFlow = getAuthFlowState();
    const retainLoginFields = currentFlow.screen === 'login' && currentFlow.form === 'login' && currentFlow.context === context;
    setBrokerConfig(null); setRegisteredAccount(null); setConfirmation(''); setRetryAt(0); setAmbiguous(false);
    setInvestorPassword('');
    if (!retainLoginFields) { setPassword(''); setName(''); setIdentity(''); }
    if (!context) return;
    setLocalError('');
  }, [context]);

  useEffect(() => {
    if (!context || !shouldFetchBrokerConfig) return;
    const controller = new AbortController();
    const isLocalTcp = context.apiBase.includes('127.0.0.1:18404');
    if (!isLocalTcp) {
      void publicBrokerFetch('/broker/config?broker_id=' + encodeURIComponent(context.brokerId), controller.signal).then(response => { if (!response.ok) throw new Error(); return response.json(); })
        .then(payload => { if (isPublicBrokerContextCurrent(context)) setBrokerConfig({ context, payload: payload?.data ?? payload }); }).catch(() => {});

      return () => controller.abort();
    }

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
        (preferredGroup ? 10000 : 0);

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
    }).catch(() => {});

    return () => controller.abort();
  }, [context, shouldFetchBrokerConfig]);

  useEffect(() => {
    if (!context || isLoggedIn || visible) return;
    const controller = new AbortController();
    void getOrrnnDemoPublicMarketCatalog(controller.signal).then(catalog => {
      if (!isPublicBrokerContextCurrent(context)) return;
      const preferences = useUserPreferences.getState();
      if (preferences.isLoggedIn) return;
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

      const saved = preferences.quoteSymbols.filter(symbol => candidatePool.includes(symbol));
      preferences.setQuoteSymbols(saved.length ? saved : prioritizedPool.slice(0, 6)); preferences.setHasSetInitialSymbols(true);
    }).catch(() => {
      if (controller.signal.aborted || !isPublicBrokerContextCurrent(context) || useUserPreferences.getState().isLoggedIn) return;
      failedGuestBrokersRef.current.add(context.brokerId.trim().toLowerCase());
      const fallback = directory.data ? resolveStartupGuestBroker(directory.data.selectableServers, failedGuestBrokersRef.current) : null;
      if (fallback && fallback.broker_id !== context.brokerId) {
        void selectGuestBroker(fallback).catch(() => {});
      }
    });

    return () => controller.abort();
  }, [context, directory.data, isLoggedIn, visible]);

  useEffect(() => {
    if (!retryAt || !visible) return;
    return scheduleAuthRetryCountdown(retryAt, setNow);
  }, [retryAt, visible]);

  const demoAllowed = isDemoRegistrationEnabled(config);
  const close = () => {
    const committed = committedNamespace.current;
    dismissAuthFlow(); setPassword(''); setConfirmation('');
    setInvestorPassword('');
    cancelBrokerSessionCommitAuthorization(authorization.current);
    committedNamespace.current = null;

    // Cancel only the incomplete session owned by this form. Opening or
    // cancelling a broker login must leave a previous account signed in.
    if (committed && captureActiveBrokerSession()?.session.cacheNamespace === committed) void logoutBrokerSession();
  };

  const submit = async () => {
    const currentFlow = getAuthFlowState();
    if (submitting.current || ['submitting', 'hydrating'].includes(currentFlow.screen) || retryAt > Date.now() && rateForm === currentFlow.form || ambiguous && currentFlow.form === 'demo' || !currentFlow.context || currentFlow.form === 'demo' && !demoAllowed) return;
    let body: string | Record<string, unknown>;
    if (currentFlow.form === 'demo' && !demoBrokerOptions.some(broker => broker.brokerId === currentFlow.context?.brokerId && broker.server)) {
      setLocalError('Choose an available broker from the broker list.'); return;
    }

    try { body = currentFlow.form === 'demo' ? demoRegistrationBody({ name: nameValue.current, email: identityValue.current, investorPassword: investorPasswordValue.current, password: passwordValue.current, confirmation: confirmationValue.current }, currentFlow.context.brokerId) : loginRequestBody(identityValue.current, passwordValue.current, currentFlow.context.brokerId); }
    catch (error) { setLocalError((error as Error).message); return; }

    const operation = beginAuthSubmission(); if (!operation) return;
    Keyboard.dismiss();
    const attempt = operation.state.attempt; const selected = operation.state.context!;
    submitting.current = attempt; setLocalError('');
    authorization.current = authorizeBrokerSessionCommit();
    const submittedPassword = passwordValue.current; const submittedRemember = rememberValue.current;
    const authStartedAt = Date.now();
    try {
      const session = await authenticateGuest(selected, operation.state.form === 'demo' ? 'register' : 'login', body, operation.signal);
      if (__DEV__) console.info('[AuthTiming] authentication response', Date.now() - authStartedAt);
      if (!isAuthAttemptCurrent(attempt)) return;
      if (operation.state.form === 'demo') setRegisteredAccount({ attempt, metadata: session.metadata });
      setAuthProgress(attempt, 'hydrating');
      let hydration: ReturnType<typeof bootstrapApp> | undefined;
      let didNavigate = false;
      const capture = await commitBrokerSession({
        verifiedContext: selected,
        session: { ...selected.endpoints, accountLogin: session.accountLogin, investor: session.investor },
        credentials: { accessToken: session.accessToken, refreshToken: session.refreshToken, expiresAt: session.expiresAt },
        account: {
          name: String(session.metadata.name || name.trim() || 'Trader'),
          serverName: String(session.metadata.server || selected.name),
          accountType: operation.state.form === 'demo' ? 'demo' : 'unknown',
          accountEnvironmentSource: operation.state.form === 'demo' ? 'demo-registration' : 'unknown',
        },
        isCurrent: () => isAuthAttemptCurrent(attempt),
        onActivated: active => {
          if (!isAuthAttemptCurrent(attempt)) return;
          committedNamespace.current = active.session.cacheNamespace;

          // Finish the ordinary login in this same activation turn. Waiting
          // for the coordinator Promise first permits a full intermediate
          // authenticated render underneath the still-visible login modal.
          if (completeAuthenticatedLogin(attempt)) {
            didNavigate = true;
            committedNamespace.current = null; setPassword(''); setConfirmation('');
            setInvestorPassword('');
            hideBrokersLaunch();
            router.dismissTo('/(tabs)/quotes');
            if (__DEV__) console.info('[AuthTiming] dashboard navigation', Date.now() - authStartedAt);
          }

          const startSessionWork = () => {
            if (!isAuthAttemptCurrent(attempt) || captureActiveBrokerSession()?.session.cacheNamespace !== active.session.cacheNamespace) return;
            hydration = Promise.resolve().then(() => bootstrapApp({ accountLogin: session.accountLogin, expectedProvenance: getActiveBrokerSessionProvenance(active.session), waitFor: 'trading' }));

            // Pending Buy/Sell still waits for verified account/policy/catalog.
            // Plain Login lets the destination paint before sockets, requests
            // and optional saved-password writes compete for its first frame.
            void hydration.catch(() => undefined);
            if (operation.state.form === 'login') {
              const passwordWrite = submittedRemember
                ? setSavedAccountPassword(selected.brokerId, session.accountLogin, submittedPassword)
                : removeSavedAccountPassword(selected.brokerId, session.accountLogin);

              void passwordWrite.catch(() => undefined);
            } else if (operation.state.form === 'demo') {
              void setSavedAccountPassword(selected.brokerId, session.accountLogin, submittedPassword).catch(() => undefined);
            }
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

      committedNamespace.current = capture.session.cacheNamespace;
      const hydrated = await (hydration ?? bootstrapApp({ accountLogin: session.accountLogin, expectedProvenance: getActiveBrokerSessionProvenance(capture.session), waitFor: 'trading' }));
      if (!isAuthAttemptCurrent(attempt)) return;
      if (!acceptTradingHydration(capture.session.cacheNamespace, hydrated.me, hydrated.accounts, hydrated.instruments)) throw new Error('Account policy or authorized symbols could not be loaded. Trading remains disabled.');
      const investor = captureActiveBrokerSession()?.session.investor === true;
      const intent = completeAuthenticatedFlow(attempt, true, investor);
      if (__DEV__) console.info('[AuthTiming] authentication ready', Date.now() - authStartedAt);
      committedNamespace.current = null; setPassword(''); setConfirmation('');
      setInvestorPassword('');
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
      if (!isAuthAttemptCurrent(attempt)) return;
      if (error instanceof GuestAuthError) { setRetryAt(error.retryAt); setRateForm(operation.state.form); setAmbiguous(error.ambiguous); }
      setAuthProgress(attempt, 'recoverable-error', error instanceof Error ? error.message : 'Authentication could not be completed.');
    } finally { if (submitting.current === attempt) submitting.current = null; }
  };

  const changeBroker = () => {
    if (!beginAuthBrokerSelection()) return;
    Keyboard.dismiss();
    brokerPickerRequest.current += 1;
    setBrokerPickerVisible(true);
    setLocalError('');
  };

  const closeBrokerPicker = () => {
    if (brokerPickerRequest.current !== pickerRequest) return;
    brokerPickerRequest.current += 1;
    setBrokerPickerVisible(false);
    cancelAuthBrokerSelection();
    setLocalError('');
  };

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
  const brokerPickerActions = useMemo(() => {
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

  const explanation = flow.intent ? `${flow.intent.side?.toUpperCase()} ${flow.intent.symbol} · ${flow.intent.volume} lots. After authentication, you will review an order draft. The order will not be sent automatically.` : undefined;
  const activeRegisteredMeta = registeredAccount?.attempt === flow.attempt ? registeredAccount.metadata : undefined;
  const demoPolicy = resolveDemoAccountPolicy(config, flow.context?.name ?? '', activeRegisteredMeta);
  const resolvePositiveBalance = (val: unknown): number | undefined => {
    if (typeof val !== 'number' && typeof val !== 'string') return undefined;
    if (typeof val === 'string' && !val.trim()) return undefined;
    const n = Number(val);

    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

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

  const coverInitialBalance = resolvePositiveBalance(config?.initial_balance ?? config?.demo_initial_balance ?? config?.default_balance);
  const coverCurrency = resolveCurrency(undefined, config);
  const dialogInitialBalance = resolvePositiveBalance(activeRegisteredMeta ? activeRegisteredMeta.balance : (config?.initial_balance ?? config?.demo_initial_balance ?? config?.default_balance));
  const dialogCurrency = resolveCurrency(activeRegisteredMeta, config);
  const isTradeChoicePopup = flow.screen === 'choice' && flow.variant === 'login';

  // What the demo dialog shows on its first render for the selected broker.
  // The pre-built launch cover uses the same values, so the dialog appears on
  // top of an identical frame.
  const coverDemoBroker = demoBrokerOptions.find(broker => broker.brokerId === context?.brokerId);
  const coverDemoError = localError || (directory.data && !coverDemoBroker?.server ? 'Choose an available broker from the broker list.' : !demoAllowed ? 'Demo signup is disabled. Login and guest browsing are available.' : '');

  return <>
    {/* A constant animation type keeps one native dialog through choice,
        Login, Demo and broker changes, avoiding competing iOS presentations. */}

    {/* Pre-built copy of the Demo Account page, revealed in the tap that opens
        the demo form and released once this dialog is on screen. */}
    <DemoAccountLaunchCover available={Boolean(context)} brokerId={context?.brokerId ?? ''} brokerName={coverDemoBroker?.name ?? ''} brokerOptions={demoBrokerOptions}
      leverage={resolveDemoAccountPolicy(config, context?.name ?? '').leverage} initialBalance={coverInitialBalance} currency={coverCurrency} error={coverDemoError}
      retryMessage={retryAt > now && rateForm === 'demo' ? `Try again in ${Math.ceil((retryAt - now) / 1000)} seconds.` : undefined}
      termsUrl={config?.terms_url ?? config?.legal?.terms_url} privacyUrl={config?.privacy_url ?? config?.legal?.privacy_url} recoveryUrl={config?.recovery_url} />

    {/* Pre-built copy of the broker Login page, revealed in the tap that picks
        a broker on the Brokers screen and released the same way. */}
    <LoginAccountLaunchCover directory={directory.data} remember={remember} />
    <Modal visible={brokerPickerVisible || visible && (Boolean(context) || flow.screen === 'select-broker')} animationType="none" onRequestClose={brokerPickerVisible ? closeBrokerPicker : close} transparent presentationStyle="overFullScreen" statusBarTranslucent navigationBarTranslucent
      onShow={releaseLaunchCoversAfterPresented}>
      {/* This native modal extends behind system bars; its insets differ from the tab navigator's. */}
      <SafeAreaProvider style={{ flex: 1, backgroundColor: isTradeChoicePopup ? 'transparent' : T.bg }}>
      {flow.screen === 'select-broker' && !flow.context ? <GuestBrokerPicker onBack={close} selectionError={localError}
        onSelectBroker={row => {
          const attempt = flow.attempt;
          if (!isAuthAttemptCurrent(attempt)) return;
          failedGuestBrokersRef.current.delete(row.broker_id.trim().toLowerCase());
          void selectGuestBroker(row).catch(error => {
            if (isAuthAttemptCurrent(attempt)) setLocalError(error instanceof Error ? error.message : 'Broker selection could not be completed.');
          });
        }} /> : visible && context ? flow.form === 'demo' && flow.screen !== 'choice' ? <DemoAccountScreen
        key={flow.context?.cacheNamespace}
        name={name} email={identity} investorPassword={investorPassword} password={password} confirmation={confirmation}
        onNameChange={setName} onEmailChange={setIdentity} onPasswordChange={setPassword} onConfirmationChange={setConfirmation}
        onInvestorPasswordChange={setInvestorPassword}
        brokerName={selectedDemoBroker?.name ?? ''} leverage={demoPolicy.leverage} initialBalance={dialogInitialBalance} currency={dialogCurrency} explanation={explanation}
        brokerId={flow.context?.brokerId ?? ''} brokerOptions={demoBrokerOptions} onSelectBroker={selectDemoBroker}
        error={localError || flow.error || (directory.data && !selectedDemoBroker?.server ? 'Choose an available broker from the broker list.' : !demoAllowed ? 'Demo signup is disabled. Login and guest browsing are available.' : '')}
        retryMessage={retryAt > now && rateForm === 'demo' ? `Try again in ${Math.ceil((retryAt - now) / 1000)} seconds.` : undefined}
        busy={busy} hydrating={flow.screen === 'hydrating'} disabled={busy || retryAt > now && rateForm === 'demo' || !demoAllowed || ambiguous || !selectedDemoBroker?.server}
        termsUrl={config?.terms_url ?? config?.legal?.terms_url} privacyUrl={config?.privacy_url ?? config?.legal?.privacy_url} recoveryUrl={config?.recovery_url}
        onSubmit={() => { void submit(); }} onBack={close}
        onLogin={() => { setInvestorPassword(''); showAuthForm('login'); setAmbiguous(false); setLocalError(''); }}
        onChangeBroker={changeBroker}
      /> : <LoginAccountScreen
        key="login" variant={loginVariant.current}
        choicePopup={isTradeChoicePopup}
        onChooseLogin={() => { showAuthForm('login'); setLocalError(''); }}
        brokerId={loginBroker.brokerId} brokerName={loginBroker.brokerName}
        serverName={loginBroker.serverName} logoUrl={loginBroker.logoUrl}
        identity={identity} password={password} remember={remember}
        onIdentityChange={setIdentity} onPasswordChange={setPassword} onRememberChange={setRemember}
        explanation={explanation} error={localError || flow.error} recoveryUrl={config?.recovery_url}
        retryMessage={retryAt > now && rateForm === 'login' ? `Try again in ${Math.ceil((retryAt - now) / 1000)} seconds.` : undefined}
        busy={busy} hydrating={flow.screen === 'hydrating'} disabled={busy || retryAt > now && rateForm === 'login'} demoAllowed={demoAllowed}
        onSubmit={() => { if (flow.screen === 'choice') showAuthForm('login'); void submit(); }}
        onDemo={() => { showAuthForm('demo'); setLocalError(''); }} onBack={close} onChangeBroker={changeBroker}
      /> : null}
      <ActionSheet visible={brokerPickerVisible} onClose={closeBrokerPicker} title="Select Broker"
        actions={brokerPickerActions} searchable searchPlaceholder="Search brokers..." detent="large"
        instantOpen entryMotion="instant" immediateHostHideOnClose runActionAfterClose={false} />
      </SafeAreaProvider>
    </Modal>
  </>;
}
