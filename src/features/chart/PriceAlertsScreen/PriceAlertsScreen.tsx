// =============================================================================
// FILE: PriceAlertsScreen.tsx
//
// The Price Alerts screen of the chart. Supports server-side price alerts
// (Above / Below / Cross on Bid / Ask / Last) and client-local Time alerts,
// with Action (Sound / Notification / Alert), Sound selection, Expiration,
// Timeout cooldown, Max Iterations, Filter tabs (All / Active / Triggered),
// per-row Enable/Disable & Re-arm controls, and Investor Read-Only gating.
// =============================================================================

import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

/**
 * Chart Feature UI: PriceAlertsScreen
 *
 * API:
 *  GET    /api/v2/alerts       — list alerts
 *  POST   /api/v2/alerts       — create alert
 *  DELETE /api/v2/alerts/{id}  — delete alert
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTheme } from '../../../ui/theme/useTheme';
import { useUserPreferences } from '../../../state/userPreferences';
import { useTranslation } from '../../../i18n/useTranslation';
import {
  useAlertsQuery,
  useCreateAlertMutation,
  useDeleteAlertMutation,
} from '../../../query/alerts';
import {
  getSessionQueryCacheNamespace,
  useActiveBrokerQuerySession,
} from '../../../query/authenticatedQueryScope';
import { useLiveSymbolQuotes } from '../../../query/websocket';
import { quotesWsService } from '../../../api/ws/quotesSocket';
import type { AlertCondition, PriceAlert } from '../../../api/alerts';
import { safeRouterBack } from '../../../utils/navigation';
import { parsePositiveDecimalInput } from '../../../utils/decimalInput';
import {
  blockInvestorTradeAction,
  useInvestorReadOnlySession,
} from '../../../hooks/useInvestorReadOnlySession';
import {
  EMPTY_ALERT_PARITY_BUCKET,
  createClientTimeAlert,
  deleteAlertMetadata,
  hydrateAlertMetadataScope,
  pruneServerAlertMetadata,
  rearmAlertState,
  recordAlertEvaluationUpdates,
  setAlertExtendedMetadata,
  toggleAlertEnabledState,
  usePriceAlertMetadataStore,
} from '../../../state/priceAlertMetadataStore';
import { AlertRow } from './AlertRow';
import {
  dispatchAlertTriggerAction,
  type InAppAlertBannerPayload,
} from './alertActionDispatch';
import {
  ALERT_ACTION_OPTIONS,
  ALERT_EXPIRATION_PRESETS,
  ALERT_FILTER_TABS,
  ALERT_MAX_ITERATION_OPTIONS,
  ALERT_SOUND_OPTIONS,
  ALERT_SOURCE_OPTIONS,
  DEFAULT_ALERT_EXTENDED_METADATA,
  evaluateAlertTrigger,
  formatDateTimeInputValue,
  mergeAlertWithParityState,
  parseExpirationTimestamp,
  parseFutureTimestamp,
  parseMaxIterations,
  parseTimeoutSeconds,
  resolveQuotePriceForSource,
  type AlertAction,
  type AlertExpirationPreset,
  type AlertExtendedMetadata,
  type AlertFilterTab,
  type AlertQuoteSnapshot,
  type AlertSound,
  type AlertSource,
  type AlertTriggeredOverride,
  type MergedPriceAlert,
} from './alertParityModel';
import { makePriceAlertsStyles } from './styles';

type PriceAlertRouteParams = {
  condition?: string | string[];
  drawingId?: string | string[];
  drawingKind?: string | string[];
  message?: string | string[];
  price?: string | string[];
  symbol?: string | string[];
};

const firstRouteParam = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const normalizeRouteSymbol = (value: string | string[] | undefined) =>
  (firstRouteParam(value) ?? '').replace(/\//g, '').trim().toUpperCase();

const normalizeRoutePrice = (value: string | string[] | undefined) => {
  const raw = (firstRouteParam(value) ?? '').trim().replace(',', '.');
  if (!raw) {
    return '';
  }

  return parsePositiveDecimalInput(raw) !== undefined ? raw : '';
};

const normalizeRouteCondition = (value: string | string[] | undefined): AlertCondition | undefined => {
  const raw = (firstRouteParam(value) ?? '').trim().toLowerCase();
  return raw === 'above' || raw === 'below' || raw === 'cross' ? raw : undefined;
};

const normalizeRouteMessage = (value: string | string[] | undefined) =>
  (firstRouteParam(value) ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();

export type PriceAlertsScreenProps = Readonly<{
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

/**
 * The Price Alerts screen: create alerts and manage saved / local time alerts.
 */
export function PriceAlertsScreen({
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: PriceAlertsScreenProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const routeParams = useLocalSearchParams<PriceAlertRouteParams>();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makePriceAlertsStyles(T, isDark), [T, isDark]);

  const navigationFocused = useIsFocused();

  // Host instances mount outside any navigator screen, where useIsFocused()
  // is always true — hostedActive is the only truthful signal for them.
  const isScreenFocused = hosted ? hostedActive : navigationFocused;

  const session = useActiveBrokerQuerySession();
  const cacheNamespace = getSessionQueryCacheNamespace(session);
  const isInvestorReadOnly = useInvestorReadOnlySession();

  const chartSymbol = useUserPreferences((s) => s.chartSymbol);
  const routePrefillSymbol = useMemo(() => normalizeRouteSymbol(routeParams.symbol), [routeParams.symbol]);
  const routePrefillPrice = useMemo(() => normalizeRoutePrice(routeParams.price), [routeParams.price]);
  const routePrefillCondition = useMemo(() => normalizeRouteCondition(routeParams.condition), [routeParams.condition]);
  const routePrefillMessage = useMemo(() => normalizeRouteMessage(routeParams.message), [routeParams.message]);

  const routePrefillKey = useMemo(
    () => [
      routePrefillSymbol,
      routePrefillPrice,
      routePrefillCondition ?? '',
      routePrefillMessage,
      firstRouteParam(routeParams.drawingId) ?? '',
      firstRouteParam(routeParams.drawingKind) ?? '',
    ].join('|'),
    [
      routeParams.drawingId,
      routeParams.drawingKind,
      routePrefillCondition,
      routePrefillMessage,
      routePrefillPrice,
      routePrefillSymbol,
    ],
  );

  // ── Alert list ───────────────────────────────────────────────────────────
  const { data: alerts = [], isLoading, isError, isSuccess, refetch, isRefetching } = useAlertsQuery({
    enabled: isScreenFocused,
  });

  const { mutate: deleteAlert } = useDeleteAlertMutation();
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);

  const handlePullRefresh = useCallback(() => {
    setIsPullRefreshing(true);
    void refetch().finally(() => setIsPullRefreshing(false));
  }, [refetch]);

  // ── Create form state ────────────────────────────────────────────────────
  const [symbol, setSymbol] = useState(routePrefillSymbol || chartSymbol || '');
  const [condition, setCondition] = useState<AlertCondition>(routePrefillCondition ?? 'above');
  const [price, setPrice] = useState(routePrefillPrice);
  const [message, setMessage] = useState(routePrefillMessage);

  // Desktop parity extended form fields
  const [source, setSource] = useState<AlertSource>(DEFAULT_ALERT_EXTENDED_METADATA.source);
  const [targetTimeInput, setTargetTimeInput] = useState('');
  const [action, setAction] = useState<AlertAction>(DEFAULT_ALERT_EXTENDED_METADATA.action);
  const [sound, setSound] = useState<AlertSound>(DEFAULT_ALERT_EXTENDED_METADATA.sound);
  const [expirationPreset, setExpirationPreset] = useState<AlertExpirationPreset>('none');
  const [customExpirationInput, setCustomExpirationInput] = useState('');
  const [timeoutSecInput, setTimeoutSecInput] = useState(String(DEFAULT_ALERT_EXTENDED_METADATA.timeoutSec));
  const [maxIterationsInput, setMaxIterationsInput] = useState('1');

  // Filter & in-app alert banner state
  const [filterTab, setFilterTab] = useState<AlertFilterTab>('all');
  const [inAppBanner, setInAppBanner] = useState<InAppAlertBannerPayload | null>(null);

  const [formError, setFormError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [appliedRoutePrefillKey, setAppliedRoutePrefillKey] = useState(routePrefillKey);

  const createAlertInFlightRef = React.useRef(false);
  const deletingAlertIdsRef = React.useRef<Set<number>>(new Set());
  const [deletingAlertIds, setDeletingAlertIds] = useState<Set<number>>(() => new Set());

  const { mutate: createAlert, isPending: isCreating } = useCreateAlertMutation();

  const isScopeHydrated = usePriceAlertMetadataStore(
    (s) => Boolean(cacheNamespace && s.hydratedNamespaces[cacheNamespace]),
  );
  const rearmRevision = usePriceAlertMetadataStore(
    (s) => (cacheNamespace ? (s.rearmRevisions[cacheNamespace] ?? 0) : 0),
  );

  // Hydrate session-scoped parity metadata on focus/namespace switch
  useEffect(() => {
    if (!isScreenFocused || !session) return;
    void hydrateAlertMetadataScope(cacheNamespace);
  }, [cacheNamespace, isScreenFocused, session]);

  // Prune stale metadata for deleted server alerts only after namespace hydration
  useEffect(() => {
    if (!session || !isScopeHydrated || !isSuccess || isError) return;
    pruneServerAlertMetadata(cacheNamespace, alerts.map((a) => a.id));
  }, [alerts, cacheNamespace, isError, isScopeHydrated, isSuccess, session]);

  useEffect(() => {
    if (!routePrefillKey || routePrefillKey === appliedRoutePrefillKey) {
      return;
    }

    if (routePrefillSymbol) {
      setSymbol(routePrefillSymbol);
    }
    if (routePrefillCondition) {
      setCondition(routePrefillCondition);
    }
    if (routePrefillPrice) {
      setPrice(routePrefillPrice);
    }

    setMessage(routePrefillMessage);
    setFormError('');
    setAppliedRoutePrefillKey(routePrefillKey);
  }, [
    appliedRoutePrefillKey,
    routePrefillCondition,
    routePrefillKey,
    routePrefillMessage,
    routePrefillPrice,
    routePrefillSymbol,
  ]);

  // ── Session metadata bucket & merged alerts ──────────────────────────────
  const parityBucket = usePriceAlertMetadataStore(
    (s) => s.buckets[cacheNamespace] ?? EMPTY_ALERT_PARITY_BUCKET,
  );

  const mergedAlerts = useMemo<MergedPriceAlert[]>(() => {
    const runtime = {
      disabledIds: parityBucket.disabledIds,
      expiredIds: parityBucket.expiredIds,
      triggeredOverrides: parityBucket.triggeredOverrides,
    };
    const mergedServer = alerts.map((item) =>
      mergeAlertWithParityState(item, parityBucket.metadataById[item.id], runtime),
    );
    const mergedTime = parityBucket.timeAlerts.map((item) =>
      mergeAlertWithParityState(item, parityBucket.metadataById[item.id], runtime),
    );
    return [...mergedTime, ...mergedServer];
  }, [alerts, parityBucket]);

  const sorted = useMemo(
    () => [...mergedAlerts].sort((a, b) => Number(a.triggered) - Number(b.triggered) || b.created_at - a.created_at || b.id - a.id),
    [mergedAlerts],
  );

  const { activeCount, triggeredCount, disabledCount, expiredCount } = useMemo(() => {
    let activeTotal = 0;
    let triggeredTotal = 0;
    let disabledTotal = 0;
    let expiredTotal = 0;
    for (const item of sorted) {
      if (item.triggered) triggeredTotal += 1;
      else if (item.expired) expiredTotal += 1;
      else if (!item.enabled) disabledTotal += 1;
      else activeTotal += 1;
    }
    return {
      activeCount: activeTotal,
      triggeredCount: triggeredTotal,
      disabledCount: disabledTotal,
      expiredCount: expiredTotal,
    };
  }, [sorted]);

  const filteredAlerts = useMemo(
    () => sorted.filter((item) => {
      if (filterTab === 'active') return !item.triggered && !item.expired && item.enabled;
      if (filterTab === 'triggered') return item.triggered;
      return true;
    }),
    [filterTab, sorted],
  );

  // ── Live quote evaluation & bounded time/expiry ticker ───────────────────
  const activePriceSymbols = useMemo(() => {
    if (!isScreenFocused) return [];
    const set = new Set<string>();
    for (const item of sorted) {
      if (item.source === 'time' || item.triggered || item.expired || !item.enabled) continue;
      const sym = item.symbol.trim().toUpperCase();
      if (sym) set.add(sym);
    }
    return Array.from(set);
  }, [isScreenFocused, sorted]);

  const activeLastSymbols = useMemo(() => {
    if (!isScreenFocused) return [];
    const set = new Set<string>();
    for (const item of sorted) {
      if (item.source !== 'last' || item.triggered || item.expired || !item.enabled) continue;
      const sym = item.symbol.trim().toUpperCase();
      if (sym) set.add(sym);
    }
    return Array.from(set);
  }, [isScreenFocused, sorted]);

  const hasActiveTimedOrExpiringAlerts = useMemo(
    () => sorted.some(
      (item) => !item.triggered && !item.expired && item.enabled && (item.source === 'time' || item.expiresAt !== null),
    ),
    [sorted],
  );

  const liveQuotes = useLiveSymbolQuotes(
    activePriceSymbols,
    isScreenFocused && activePriceSymbols.length > 0,
  );

  const lastPricesBySymbolRef = useRef<Record<string, number>>({});
  const [lastTickRevision, setLastTickRevision] = useState(0);

  useEffect(() => {
    if (!isScreenFocused || activeLastSymbols.length === 0) {
      return undefined;
    }
    const unsubscribers = activeLastSymbols.map((sym) =>
      quotesWsService.subscribeToSymbol(sym, (tick) => {
        if (typeof tick.last === 'number' && Number.isFinite(tick.last) && tick.last > 0) {
          lastPricesBySymbolRef.current[sym] = tick.last;
          setLastTickRevision((rev) => rev + 1);
        }
      }),
    );
    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [activeLastSymbols, isScreenFocused]);

  const [timerRevision, setTimerRevision] = useState(0);
  useEffect(() => {
    if (!isScreenFocused || !hasActiveTimedOrExpiringAlerts) {
      return undefined;
    }
    const timeoutId = setTimeout(() => {
      setTimerRevision((rev) => rev + 1);
    }, 1000);
    return () => {
      clearTimeout(timeoutId);
    };
  }, [hasActiveTimedOrExpiringAlerts, isScreenFocused, timerRevision]);

  const activePriceSymbolsRef = useRef<string[]>(activePriceSymbols);
  activePriceSymbolsRef.current = activePriceSymbols;

  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;

  const previousSourcePricesRef = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!isScreenFocused || !session || !isScopeHydrated) return;

    const latestBucket = usePriceAlertMetadataStore.getState().buckets[cacheNamespace] ?? EMPTY_ALERT_PARITY_BUCKET;
    const runtimeSnapshot = {
      disabledIds: latestBucket.disabledIds,
      expiredIds: latestBucket.expiredIds,
      triggeredOverrides: latestBucket.triggeredOverrides,
    };
    const candidates: MergedPriceAlert[] = [
      ...latestBucket.timeAlerts.map((item) =>
        mergeAlertWithParityState(item, latestBucket.metadataById[item.id], runtimeSnapshot),
      ),
      ...alertsRef.current.map((item) =>
        mergeAlertWithParityState(item, latestBucket.metadataById[item.id], runtimeSnapshot),
      ),
    ];
    if (candidates.length === 0) return;

    const nowMs = Date.now();
    const newlyTriggered: Array<{
      id: number;
      nextOverride: AlertTriggeredOverride;
      completed: boolean;
      mergedAlert: MergedPriceAlert;
    }> = [];
    const newlyExpiredIds: number[] = [];

    for (const item of candidates) {
      if (item.triggered) continue;
      const sym = item.symbol.trim().toUpperCase();
      const quoteSnapshot: AlertQuoteSnapshot | undefined = sym
        ? {
            ...(liveQuotes[sym] ?? {}),
            last: lastPricesBySymbolRef.current[sym],
          }
        : undefined;
      const sourceKey = item.source !== 'time' && sym ? `${sym}:${item.source}` : '';
      const prevPrice = sourceKey ? previousSourcePricesRef.current[sourceKey] : undefined;

      const meta: AlertExtendedMetadata = {
        source: item.source,
        action: item.action,
        sound: item.sound,
        expiresAt: item.expiresAt,
        timeoutSec: item.timeoutSec,
        maxIterations: item.maxIterations,
        targetTimeMs: item.targetTimeMs,
      };

      const evalResult = evaluateAlertTrigger({
        alert: item,
        metadata: meta,
        runtime: {
          disabled: !item.enabled,
          override: latestBucket.triggeredOverrides[item.id],
        },
        quote: quoteSnapshot,
        previousPrice: prevPrice,
        nowMs,
      });

      if (evalResult.triggered) {
        newlyTriggered.push({
          id: item.id,
          nextOverride: evalResult.nextOverride,
          completed: evalResult.completed,
          mergedAlert: {
            ...item,
            triggered: evalResult.completed,
            triggeredAt: evalResult.completed ? nowMs : item.triggeredAt,
            iterationCount: evalResult.iterationCount,
            lastTriggeredAt: nowMs,
          },
        });
      } else if (evalResult.expired && !item.expired) {
        newlyExpiredIds.push(item.id);
      }
    }

    // Record latest observed prices per symbol/source for future cross evaluations.
    for (const sym of activePriceSymbolsRef.current) {
      const quoteSnapshot: AlertQuoteSnapshot = {
        ...(liveQuotes[sym] ?? {}),
        last: lastPricesBySymbolRef.current[sym],
      };
      for (const src of ['bid', 'ask', 'last'] as const) {
        const px = resolveQuotePriceForSource(quoteSnapshot, src);
        if (px !== null) {
          previousSourcePricesRef.current[`${sym}:${src}`] = px;
        }
      }
    }

    if (newlyTriggered.length > 0 || newlyExpiredIds.length > 0) {
      recordAlertEvaluationUpdates(cacheNamespace, {
        triggered: newlyTriggered.map(({ id, nextOverride, completed }) => ({
          id,
          nextOverride,
          completed,
        })),
        expiredIds: newlyExpiredIds,
      });

      for (const entry of newlyTriggered) {
        dispatchAlertTriggerAction(entry.mergedAlert, {
          onInAppAlert: (banner) => setInAppBanner(banner),
          nowMs: () => nowMs,
        });
      }
    }
  }, [
    alerts,
    cacheNamespace,
    isScopeHydrated,
    isScreenFocused,
    lastTickRevision,
    liveQuotes,
    parityBucket.disabledIds,
    parityBucket.metadataById,
    parityBucket.timeAlerts.length,
    rearmRevision,
    session,
    timerRevision,
  ]);

  // ── Parity form & action helpers ─────────────────────────────────────────
  const isTimeSource = source === 'time';
  const hasAnyAlerts = sorted.length > 0;

  const blockInvestorForCreate = () => isInvestorReadOnly && blockInvestorTradeAction(t);
  const blockInvestorForDelete = () => isInvestorReadOnly && blockInvestorTradeAction(t);

  const buildPendingAlertMetadata = (): AlertExtendedMetadata | null => {
    const nowMs = Date.now();
    const timeoutSec = parseTimeoutSeconds(timeoutSecInput);
    if (timeoutSec === null || timeoutSec > 3600) {
      setFormError('Timeout must be between 0 and 3600 seconds');
      return null;
    }

    const maxIterations = parseMaxIterations(maxIterationsInput);
    if (maxIterations === undefined) {
      setFormError('Select a valid max iterations value');
      return null;
    }

    let expiresAt: number | null = null;
    if (expirationPreset === 'custom') {
      const parsedExp = parseExpirationTimestamp(customExpirationInput, nowMs);
      if (parsedExp === undefined || parsedExp === null) {
        setFormError('Enter a valid future expiration time');
        return null;
      }
      expiresAt = parsedExp;
    } else if (expirationPreset !== 'none') {
      const preset = ALERT_EXPIRATION_PRESETS.find((p) => p.value === expirationPreset);
      if (preset?.durationMs) {
        expiresAt = nowMs + preset.durationMs;
      }
    }

    return {
      source,
      action,
      sound,
      expiresAt,
      timeoutSec,
      maxIterations,
      targetTimeMs: null,
    };
  };

  const handleCreateTimeAlert = () => {
    const nowMs = Date.now();
    const targetTimeMs = parseFutureTimestamp(targetTimeInput, nowMs);
    if (targetTimeMs === undefined || targetTimeMs === null) {
      setFormError('Enter a valid future target time (e.g. HH:MM or YYYY-MM-DD HH:MM)');
      return;
    }

    const meta = buildPendingAlertMetadata();
    if (!meta) return;

    setFormError('');
    createClientTimeAlert(cacheNamespace, {
      symbol: symbol.trim().toUpperCase(),
      message: message.trim(),
      targetTimeMs,
      metadata: {
        ...meta,
        source: 'time',
        targetTimeMs,
      },
      nowMs,
    });
    setTargetTimeInput('');
    setMessage('');
  };

  const attachCreatedAlertMetadata = (
    created: Partial<PriceAlert> | undefined,
    meta: AlertExtendedMetadata,
  ) => {
    if (created && typeof created.id === 'number' && Number.isSafeInteger(created.id) && created.id > 0) {
      setAlertExtendedMetadata(cacheNamespace, created.id, meta);
    }
  };

  const removeLocalTimeAlert = (id: number) => {
    deleteAlertMetadata(cacheNamespace, id);
  };

  const cleanupDeletedAlertMetadata = (id: number) => {
    deleteAlertMetadata(cacheNamespace, id);
  };

  const handleToggleEnabled = useCallback((item: MergedPriceAlert) => {
    if (isInvestorReadOnly && blockInvestorTradeAction(t)) return;
    if (item.expired && !item.triggered) return;
    toggleAlertEnabledState(cacheNamespace, item.id);
  }, [cacheNamespace, isInvestorReadOnly, t]);

  const handleRearm = useCallback((item: MergedPriceAlert) => {
    if (isInvestorReadOnly && blockInvestorTradeAction(t)) return;
    rearmAlertState(cacheNamespace, item.id);
  }, [cacheNamespace, isInvestorReadOnly, t]);

  // "Set Alert" pressed: check the form and create the alert.
  const handleCreate = () => {
    if (createAlertInFlightRef.current || isCreating) {
      return;
    }

    if (typeof blockInvestorForCreate === 'function' && blockInvestorForCreate()) {
      return;
    }

    const activeSource = typeof source !== 'undefined' ? source : 'bid';
    if (activeSource === 'time') {
      if (typeof handleCreateTimeAlert === 'function') {
        handleCreateTimeAlert();
      }
      return;
    }

    const trimmedSymbol = symbol.trim().toUpperCase();
    const parsedPrice = parsePositiveDecimalInput(price);

    if (!trimmedSymbol) { setFormError('Symbol is required'); return; }

    if (parsedPrice === undefined) {
      setFormError('Enter a valid price greater than 0');
      return;
    }

    const pendingMetadata = typeof buildPendingAlertMetadata === 'function'
      ? buildPendingAlertMetadata()
      : undefined;
    if (pendingMetadata === null) {
      return;
    }

    setFormError('');
    createAlertInFlightRef.current = true;

    createAlert(
      {
        symbol: trimmedSymbol,
        condition,
        price: parsedPrice,
        message: message.trim() || undefined,
      },
      {
        onSuccess: (created) => {
          if (typeof attachCreatedAlertMetadata === 'function' && pendingMetadata) {
            attachCreatedAlertMetadata(created, pendingMetadata);
          }
          setPrice('');
          setMessage('');
        },

        // Failed: show an investor-read-only or generic error under the form.
        onError: (err: unknown) => {
          const rec = (err as { response?: { status?: number; data?: { error?: string; message?: string } } })?.response;
          const translate = typeof t === 'function' ? t : (value: string) => value;
          if (rec?.status === 403 || rec?.data?.error === 'INVESTOR_READ_ONLY') {
            setFormError(translate('Investor sessions are read-only and cannot modify price alerts.'));
          } else {
            setFormError(rec?.data?.message || 'Failed to create alert. Please try again.');
          }
        },

        onSettled: () => {
          createAlertInFlightRef.current = false;
        },
      },
    );
  };

  // Trash button pressed for one alert.
  const handleDelete = (id: number) => {
    if (typeof blockInvestorForDelete === 'function' && blockInvestorForDelete()) {
      return;
    }

    if (id < 0 && typeof removeLocalTimeAlert === 'function') {
      removeLocalTimeAlert(id);
      return;
    }

    if (deletingAlertIdsRef.current.has(id)) {
      return;
    }

    const nextDeletingIds = new Set(deletingAlertIdsRef.current);
    setDeleteError('');
    nextDeletingIds.add(id);
    deletingAlertIdsRef.current = nextDeletingIds;
    setDeletingAlertIds(nextDeletingIds);

    deleteAlert(id, {
      onSuccess: () => {
        if (typeof cleanupDeletedAlertMetadata === 'function') {
          cleanupDeletedAlertMetadata(id);
        }
      },

      // Failed: show an investor-read-only or generic error above the list.
      onError: (err: unknown) => {
        const rec = (err as { response?: { status?: number; data?: { error?: string; message?: string } } })?.response;
        const translate = typeof t === 'function' ? t : (value: string) => value;
        if (rec?.status === 403 || rec?.data?.error === 'INVESTOR_READ_ONLY') {
          setDeleteError(translate('Investor sessions are read-only and cannot modify price alerts.'));
        } else {
          setDeleteError(rec?.data?.message || 'Failed to delete alert. Please try again.');
        }
      },

      onSettled: () => {
        const next = new Set(deletingAlertIdsRef.current);
        next.delete(id);
        deletingAlertIdsRef.current = next;
        setDeletingAlertIds(next);
      },
    });
  };

  // ── Render helpers for parity sections (guarded in JSX for AST VM tests) ──
  const renderInAppAlertBanner = () => {
    if (!inAppBanner) return null;
    return (
      <View style={styles.alertBanner} accessibilityLiveRegion="polite">
        <Ionicons name="notifications" size={20} color="#F59E0B" />
        <View style={styles.alertBannerBody}>
          <Text style={[styles.alertBannerTitle, { color: T.text }]}>{t(inAppBanner.title)}</Text>
          <Text style={[styles.alertBannerText, { color: T.textSub }]}>{inAppBanner.body}</Text>
        </View>
        <Pressable
          hitSlop={10}
          onPress={() => setInAppBanner(null)}
          accessibilityLabel={t('Dismiss alert banner')}
          style={styles.alertBannerDismiss}
        >
          <Ionicons name="close" size={18} color={T.textMuted} />
        </Pressable>
      </View>
    );
  };

  const renderInvestorReadOnlyBanner = () => {
    if (!isInvestorReadOnly) return null;
    return (
      <View style={styles.readOnlyBanner}>
        <Ionicons name="lock-closed-outline" size={15} color={T.textMuted} />
        <Text style={[styles.readOnlyBannerText, { color: T.textMuted }]}>
          {t('Read-only investor session — creating or modifying alerts is disabled')}
        </Text>
      </View>
    );
  };

  const renderSourceSelector = () => (
    <>
      <View style={styles.fieldRow}>
        <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Source')}</Text>
        <View style={styles.conditionToggle}>
          {ALERT_SOURCE_OPTIONS.map((opt) => {
            const selected = source === opt.value;
            return (
              <Pressable
                key={opt.value}
                style={[
                  styles.compactPill,
                  selected && { backgroundColor: T.accent, borderColor: T.accent },
                ]}
                onPress={() => {
                  setSource(opt.value);
                  setFormError('');
                  if (opt.value === 'time' && !targetTimeInput) {
                    setTargetTimeInput(formatDateTimeInputValue(Date.now() + 5 * 60_000));
                  }
                }}
              >
                <Text style={[styles.compactPillText, { color: selected ? '#FFFFFF' : T.textMuted }]}>
                  {t(opt.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={styles.separator} />
    </>
  );

  const renderTimeTargetField = () => (
    <View style={styles.fieldRow}>
      <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Time')}</Text>
      <TextInput
        style={[styles.fieldInputSmall, { color: T.text }]}
        value={targetTimeInput}
        onChangeText={setTargetTimeInput}
        placeholder="YYYY-MM-DD HH:MM or HH:MM"
        placeholderTextColor={placeholderColor}
        autoCapitalize="none"
        returnKeyType="next"
      />
    </View>
  );

  const renderExtendedFormFields = () => (
    <>
      <View style={styles.separator} />
      <View style={styles.fieldRow}>
        <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Action')}</Text>
        <View style={styles.conditionToggle}>
          {ALERT_ACTION_OPTIONS.map((opt) => {
            const selected = action === opt.value;
            return (
              <Pressable
                key={opt.value}
                style={[
                  styles.compactPill,
                  selected && { backgroundColor: T.accent, borderColor: T.accent },
                ]}
                onPress={() => setAction(opt.value)}
              >
                <Text style={[styles.compactPillText, { color: selected ? '#FFFFFF' : T.textMuted }]}>
                  {t(opt.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.separator} />
      <View style={[styles.fieldRow, action !== 'sound' && { opacity: 0.45 }]}>
        <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Sound')}</Text>
        <View style={styles.conditionToggle}>
          {ALERT_SOUND_OPTIONS.map((opt) => {
            const selected = sound === opt.value;
            return (
              <Pressable
                key={opt.value}
                disabled={action !== 'sound'}
                style={[
                  styles.compactPill,
                  selected && { backgroundColor: T.accent, borderColor: T.accent },
                ]}
                onPress={() => setSound(opt.value)}
              >
                <Text style={[styles.compactPillText, { color: selected ? '#FFFFFF' : T.textMuted }]}>
                  {t(opt.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.separator} />
      <View style={styles.fieldColumnRow}>
        <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Expiration')}</Text>
        <View style={styles.pillWrapRow}>
          {ALERT_EXPIRATION_PRESETS.map((opt) => {
            const selected = expirationPreset === opt.value;
            return (
              <Pressable
                key={opt.value}
                style={[
                  styles.compactPill,
                  selected && { backgroundColor: T.accent, borderColor: T.accent },
                ]}
                onPress={() => {
                  setExpirationPreset(opt.value);
                  setFormError('');
                  if (opt.value === 'custom' && !customExpirationInput) {
                    setCustomExpirationInput(formatDateTimeInputValue(Date.now() + 60 * 60_000));
                  }
                }}
              >
                <Text style={[styles.compactPillText, { color: selected ? '#FFFFFF' : T.textMuted }]}>
                  {t(opt.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {expirationPreset === 'custom' && (
          <TextInput
            style={[styles.fieldInputSmall, { color: T.text, textAlign: 'left', paddingTop: 4 }]}
            value={customExpirationInput}
            onChangeText={setCustomExpirationInput}
            placeholder="YYYY-MM-DDTHH:MM:SS or HH:MM"
            placeholderTextColor={placeholderColor}
            autoCapitalize="none"
          />
        )}
      </View>

      <View style={styles.separator} />
      <View style={styles.fieldRow}>
        <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Timeout (s)')}</Text>
        <TextInput
          style={[styles.fieldInput, { color: T.text }]}
          value={timeoutSecInput}
          onChangeText={setTimeoutSecInput}
          placeholder="10"
          placeholderTextColor={placeholderColor}
          keyboardType="number-pad"
          returnKeyType="next"
        />
      </View>

      <View style={styles.separator} />
      <View style={styles.fieldColumnRow}>
        <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Max Iterations')}</Text>
        <View style={styles.pillWrapRow}>
          {ALERT_MAX_ITERATION_OPTIONS.map((opt) => {
            const selected = maxIterationsInput === opt.value;
            return (
              <Pressable
                key={opt.value}
                style={[
                  styles.compactPill,
                  selected && { backgroundColor: T.accent, borderColor: T.accent },
                ]}
                onPress={() => setMaxIterationsInput(opt.value)}
              >
                <Text style={[styles.compactPillText, { color: selected ? '#FFFFFF' : T.textMuted }]}>
                  {opt.value === '0' ? t(opt.label) : opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </>
  );

  const renderListFilterBar = () => {
    const countsByTab: Record<AlertFilterTab, number> = {
      all: sorted.length,
      active: activeCount,
      triggered: triggeredCount,
    };
    return (
      <View style={styles.filterBar}>
        <View style={styles.filterTabs}>
          {ALERT_FILTER_TABS.map((tab) => {
            const selected = filterTab === tab.value;
            return (
              <Pressable
                key={tab.value}
                style={[
                  styles.filterTab,
                  selected && { backgroundColor: T.accent, borderColor: T.accent },
                ]}
                onPress={() => setFilterTab(tab.value)}
              >
                <Text style={[styles.filterTabText, { color: selected ? '#FFFFFF' : T.textMuted }]}>
                  {t(tab.label)} ({countsByTab[tab.value]})
                </Text>
              </Pressable>
            );
          })}
        </View>
        {sorted.length > 0 && (
          <View style={styles.summaryRow}>
            <Text style={[styles.summaryText, { color: T.textMuted }]}>
              {t('Total')}: {sorted.length}
            </Text>
            <Text style={[styles.summaryText, { color: T.up }]}>
              {t('Active')}: {activeCount}
            </Text>
            <Text style={[styles.summaryText, { color: T.textMuted }]}>
              {t('Triggered')}: {triggeredCount}
            </Text>
            {disabledCount > 0 && (
              <Text style={[styles.summaryText, { color: T.textMuted }]}>
                {t('Disabled')}: {disabledCount}
              </Text>
            )}
            {expiredCount > 0 && (
              <Text style={[styles.summaryText, { color: T.down }]}>
                {t('Expired')}: {expiredCount}
              </Text>
            )}
          </View>
        )}
      </View>
    );
  };

  const screenBg = T.bg;
  const placeholderColor = isDark ? T.textFaint : '#94A3B8';
  const sectionIconColor = isDark ? T.textMuted : '#64748B';

  return (
    <View style={[styles.screen, { backgroundColor: screenBg }]}>
      <View style={{ height: insets.top, backgroundColor: screenBg }} />

      {/* ── Header ── */}
      <View
        style={[
          styles.header,
          { backgroundColor: screenBg },
          Platform.OS === 'ios' && {
            paddingLeft: 12 + insets.left,
            paddingRight: 12 + insets.right,
          },
        ]}
      >
        <Pressable
          onPress={() => {
            if (hosted && onHostedBack) {
              onHostedBack();
              return;
            }

            safeRouterBack(router, '/chart/settings');
          }}
          activateOnPressIn
          activateOnTouchStart
          unstable_pressDelay={0}
          hitSlop={16}
          style={styles.headerBtn}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: T.text }]} numberOfLines={1}>
          {t('Price Alerts')}
        </Text>
        <View style={styles.headerBtn} />
      </View>

      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          canCancelContentTouches={Platform.OS === 'ios'}
          style={styles.flex1}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 32 },
            Platform.OS === 'ios' && {
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          refreshControl={
            <RefreshControl
              refreshing={isPullRefreshing}
              onRefresh={handlePullRefresh}
              tintColor={isDark ? T.textSub : '#131722'}
              colors={[T.accent]}
              progressBackgroundColor={isDark ? T.glass2 : '#FFFFFF'}
            />
          }
        >
          {typeof renderInAppAlertBanner === 'function' ? renderInAppAlertBanner() : null}
          {typeof renderInvestorReadOnlyBanner === 'function' ? renderInvestorReadOnlyBanner() : null}

          {/* ── Create Alert Form ── */}
          <View style={styles.sectionHeader}>
            <Ionicons name="add-circle-outline" size={14} color={sectionIconColor} />
            <Text style={styles.sectionTitle}>{t('NEW ALERT')}</Text>
          </View>

          <View style={styles.card}>
            {typeof renderSourceSelector === 'function' ? renderSourceSelector() : null}

            {/* Symbol */}
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Symbol')}</Text>
              <TextInput
                style={[styles.fieldInput, { color: T.text }]}
                value={symbol}
                onChangeText={(v) => setSymbol(v.toUpperCase())}
                placeholder={typeof isTimeSource !== 'undefined' && isTimeSource ? t('Optional (e.g. EURUSD)') : t('e.g. EURUSD')}
                placeholderTextColor={placeholderColor}
                autoCapitalize="characters"
                returnKeyType="next"
              />
            </View>
            <View style={styles.separator} />

            {/* Condition toggle (`above`, `below`, and `cross` supported by backend `/api/v2/alerts`) */}
            <View style={[styles.fieldRow, typeof isTimeSource !== 'undefined' && isTimeSource && { opacity: 0.45 }]}>
              <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Condition')}</Text>
              <View style={styles.conditionToggle}>
                {(['above', 'below', 'cross'] as AlertCondition[]).map((c) => {
                  const activeColor = c === 'above'
                    ? T.trading.buy.primary
                    : c === 'cross'
                      ? T.accent
                      : T.trading.sell.primary;
                  const label = c === 'above'
                    ? `▲ ${t('Above')}`
                    : c === 'cross'
                      ? `↕ ${t('Cross')}`
                      : `▼ ${t('Below')}`;
                  return (
                    <Pressable
                      key={c}
                      disabled={typeof isTimeSource !== 'undefined' && isTimeSource}
                      style={[
                        styles.conditionPill,
                        condition === c && {
                          backgroundColor: activeColor,
                          borderColor: activeColor,
                        },
                      ]}
                      onPress={() => {
                        if (typeof isTimeSource === 'undefined' || !isTimeSource) {
                          setCondition(c);
                        }
                      }}
                    >
                      <Text style={[
                        styles.conditionPillText,
                        { color: condition === c ? '#FFFFFF' : T.textMuted },
                      ]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.separator} />

            {/* Price or Target Time */}
            {typeof isTimeSource !== 'undefined' && isTimeSource && typeof renderTimeTargetField === 'function'
              ? renderTimeTargetField()
              : (
                <View style={styles.fieldRow}>
                  <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Price')}</Text>
                  <TextInput
                    style={[styles.fieldInput, { color: T.text }]}
                    value={price}
                    onChangeText={setPrice}
                    placeholder="0.00000"
                    placeholderTextColor={placeholderColor}
                    keyboardType="decimal-pad"
                    returnKeyType="next"
                  />
                </View>
              )
            }
            <View style={styles.separator} />

            {/* Message (optional) */}
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Note')}</Text>
              <TextInput
                style={[styles.fieldInput, { color: T.text }]}
                value={message}
                onChangeText={setMessage}
                placeholder={t('Optional notification note')}
                placeholderTextColor={placeholderColor}
                returnKeyType="done"
              />
            </View>

            {typeof renderExtendedFormFields === 'function' ? renderExtendedFormFields() : null}

            {/* Error */}
            {!!formError && (
              <View style={styles.errorRow}>
                <Ionicons name="warning-outline" size={14} color={T.down} />
                <Text style={[styles.errorText, { color: T.down }]}>{t(formError)}</Text>
              </View>
            )}

            {/* Submit */}
            <Pressable
              style={[styles.createBtn, { backgroundColor: T.accent }, isCreating && { opacity: 0.6 }]}
              onPress={handleCreate}
              disabled={isCreating}
            >
              {isCreating
                ? <ActivityIndicator size="small" color="#FFFFFF" />
                : <Text style={styles.createBtnText}>{t('Set Alert')}</Text>
              }
            </Pressable>
          </View>

          {/* ── Active Alerts ── */}
          <View style={styles.sectionHeader}>
            <Ionicons name="notifications-outline" size={14} color={sectionIconColor} />
            <Text style={styles.sectionTitle}>
              {t('MY ALERTS')}{sorted.length > 0 ? ` (${sorted.length})` : ''}
            </Text>
          </View>

          {typeof renderListFilterBar === 'function' ? renderListFilterBar() : null}

          {(isError || !!deleteError) && (
            <View style={styles.emptyCard} accessibilityLiveRegion="polite">
              <Ionicons name="warning-outline" size={24} color={T.down} />
              {isError && (
                <>
                  <Text style={[styles.emptySubText, { color: T.down }]}>
                    {t('Unable to load alerts. Please try again.')}
                  </Text>

                  <Pressable onPress={() => { void refetch(); }} disabled={isRefetching}
                    accessibilityRole="button" style={[styles.createBtn, { backgroundColor: T.accent }]}>
                    <Text style={styles.createBtnText}>{t('Retry')}</Text>
                  </Pressable>
                </>
              )}

              {!!deleteError && (
                <Text style={[styles.emptySubText, { color: T.down }]}>{t(deleteError)}</Text>
              )}
            </View>
          )}

          {isLoading ? (
            <ActivityIndicator size="small" color={T.accent} style={{ marginTop: 24 }} />
          ) : (typeof filteredAlerts !== 'undefined' ? filteredAlerts : sorted).length === 0 ? (
            !isError && <View style={styles.emptyCard}>
              <Ionicons name="notifications-off-outline" size={36} color={isDark ? T.textDimmed : '#CBD5E1'} />
              <Text style={[styles.emptyText, { color: T.textMuted }]}>
                {typeof hasAnyAlerts !== 'undefined' && hasAnyAlerts
                  ? t('No alerts match this filter')
                  : t('No alerts set')}
              </Text>
              <Text style={[styles.emptySubText, { color: isDark ? T.textMuted : '#94A3B8' }]}>
                {typeof hasAnyAlerts !== 'undefined' && hasAnyAlerts
                  ? t('Try switching to All alerts above')
                  : t('Create an alert above to get notified when a price level is reached')}
              </Text>
            </View>
          ) : (
            <View style={styles.card}>
              {(typeof filteredAlerts !== 'undefined' ? filteredAlerts : sorted).map((alert, idx, list) => (
                <AlertRow
                  key={alert.id}
                  alert={alert}
                  onDelete={() => handleDelete(alert.id)}
                  onToggleEnabled={typeof handleToggleEnabled === 'function' ? () => handleToggleEnabled(alert as MergedPriceAlert) : undefined}
                  onRearm={typeof handleRearm === 'function' ? () => handleRearm(alert as MergedPriceAlert) : undefined}
                  isDeleting={deletingAlertIds.has(alert.id)}
                  isReadOnly={typeof isInvestorReadOnly !== 'undefined' ? isInvestorReadOnly : false}
                  isLast={idx === list.length - 1}
                  T={T}
                  isDark={isDark}
                  styles={styles}
                />
              ))}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
