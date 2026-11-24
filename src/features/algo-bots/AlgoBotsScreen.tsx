// =============================================================================
// FILE: src/features/algo-bots/AlgoBotsScreen.tsx
// PURPOSE: Mobile Live Algo Bots management & e-Consent Risk Waiver screen
//   (`STEP-22` / `STEP-24`).
// ARCHITECTURE:
//   - Strictly scoped to the authenticated `(brokerId, accountLogin)` session.
//   - Synchronizes via `/api/v2/workspace/snapshot`, `/api/v2/workspace/changes`,
//     `EventKind = 8` binary stream deltas (`BinaryTradeEventSubscriber`), and
//     optimistic `base_entity_rev` CAS mutations across Desktop/Web/Mobile.
//   - Enforces Demo-only visibility/guard when live accounts are disabled,
//     Investor read-only lock, confirmation prompts for Start/Stop/Kill/Delete,
//     and mandatory `POST /api/v2/algo/consent` risk disclosure gate.
//   - Strictly uses `useTheme()` (`ThemeColors` tokens), `useIsDarkTheme()`,
//     `Screen`, `FastPressable`, `SectionHeader`, and `OVERLAY_MODAL_PROPS` with
//     ZERO invented colors or custom fonts.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { apiClient } from '../../api/apiClient';
import { BinaryTradeEventSubscriber, resolveLocalBridgeOrigin } from '../../api/ws/binaryTradeEvents';
import { useTranslation } from '../../i18n/useTranslation';
import { captureActiveBrokerSession, subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { SectionHeader } from '../../ui/components/SectionHeader';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { spacing } from '../../ui/theme';
import { type ThemeColors, useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';
import { BacktestReportViewerScreenInner } from './BacktestReportViewerScreen';
import {
  ALGO_RISK_WAIVER_CLAUSES,
  algoBotsWorkspaceClient,
  formatSha256Short,
  registerAlgoBotsRuntimeAdapter,
  type AccountEnvironmentKind,
  type AlgoBotAction,
  type AlgoBotInstance,
  type AlgoBotLogEntry,
  type AlgoBotStatus,
  type AlgoHttpTransport,
  type AlgoTenantScope,
} from './algoBotsApi';

type BotsSectionTab = 'bots' | 'logs';
type BotStatusFilter = 'all' | 'running' | 'stopped' | 'alerts';

type PendingConfirmState = Readonly<{
  bot: AlgoBotInstance;
  kind: AlgoBotAction | 'delete';
}>;

export type AlgoBotsScreenProps = Readonly<{
  isScreenFocused?: boolean;
  onOpenBacktestReport?: () => void;
  onBack?: () => void;
}>;

const CHANGES_POLL_INTERVAL_MS = 8_000;

const mobileRuntimeTransport: AlgoHttpTransport = async ({
  method,
  v2Path,
  directUrl,
  body,
  headers,
  signal,
}) => {
  const capture = captureActiveBrokerSession();
  const bodyStr = body !== undefined ? JSON.stringify(body) : undefined;
  if (capture?.session) {
    return apiClient(v2Path, {
      method,
      apiVersion: 'v2',
      headers,
      body: bodyStr,
      signal,
    });
  }
  return fetch(directUrl, {
    method,
    headers,
    body: bodyStr,
    signal,
  });
};

function resolveActiveMobileScope(prefs: {
  isLoggedIn: boolean;
  brokerId: string;
  brokerServerUrl: string;
  accountType: AccountEnvironmentKind;
  isDemoAccount: boolean;
  accountDetails: { id: string } | null;
}): AlgoTenantScope | null {
  const capture = captureActiveBrokerSession();
  if (capture?.session) {
    const loginNum = Number(String(capture.session.accountLogin ?? '').trim());
    if (capture.session.brokerId.trim() && Number.isSafeInteger(loginNum) && loginNum > 0) {
      const resolvedAccountType: AccountEnvironmentKind =
        prefs.accountType !== 'unknown'
          ? prefs.accountType
          : prefs.isDemoAccount
            ? 'demo'
            : 'unknown';
      return {
        brokerId: capture.session.brokerId,
        accountLogin: loginNum,
        accountType: resolvedAccountType,
        investor: Boolean(capture.session.investor),
        apiBase: capture.session.apiBase || prefs.brokerServerUrl || null,
      };
    }
  }

  if (prefs.isLoggedIn && prefs.brokerId.trim() && prefs.accountDetails?.id) {
    const loginNum = Number(String(prefs.accountDetails.id).trim());
    if (Number.isSafeInteger(loginNum) && loginNum > 0) {
      return {
        brokerId: prefs.brokerId.trim(),
        accountLogin: loginNum,
        accountType: prefs.accountType !== 'unknown' ? prefs.accountType : prefs.isDemoAccount ? 'demo' : 'unknown',
        investor: false,
        apiBase: prefs.brokerServerUrl || null,
      };
    }
  }

  return null;
}

function getStatusBadgeAppearance(
  status: AlgoBotStatus,
  T: ThemeColors,
): { label: string; color: string; bg: string; border: string } {
  switch (status) {
    case 'running':
      return { label: 'RUNNING', color: T.up, bg: T.upGlow, border: T.up };
    case 'paused_divergence':
      return {
        label: 'PAUSED (DIVERGENCE)',
        color: T.categories.crypto,
        bg: T.glass1,
        border: T.categories.crypto,
      };
    case 'circuit_open':
      return {
        label: 'CIRCUIT OPEN',
        color: T.categories.crypto,
        bg: T.glass1,
        border: T.categories.crypto,
      };
    case 'killed':
      return { label: 'KILLED', color: T.down, bg: T.downGlow, border: T.down };
    case 'stopped':
    default:
      return { label: 'STOPPED', color: T.textMuted, bg: T.glass1, border: T.border };
  }
}

function BotStatusCard({
  bot,
  pendingKind,
  investorReadOnly,
  startGateError,
  T,
  isDark,
  onRequestAction,
}: {
  bot: AlgoBotInstance;
  pendingKind: AlgoBotAction | 'delete' | undefined;
  investorReadOnly: boolean;
  startGateError: string | null;
  T: ThemeColors;
  isDark: boolean;
  onRequestAction: (bot: AlgoBotInstance, kind: AlgoBotAction | 'delete') => void;
}) {
  const badge = getStatusBadgeAppearance(bot.status, T);
  const solidInk = isDark ? T.text : T.bgSecondary;
  const isBusy = pendingKind !== undefined;
  const isRunning = bot.status === 'running';
  const isKilled = bot.status === 'killed';

  return (
    <View
      testID={`algo-bot-card-${bot.botId}`}
      style={[styles.botCard, { backgroundColor: T.glass2, borderColor: T.border }]}
    >
      <View style={styles.botCardTop}>
        <View style={styles.flexShrinkOne}>
          <Text numberOfLines={1} style={[styles.botTitle, { color: T.text }]}>
            {bot.scriptName}
          </Text>
          <Text style={[styles.botSubtitle, { color: T.textSub }]}>
            {bot.symbol} · {bot.timeframe} · Magic #{bot.magicNumber}
          </Text>
        </View>

        <View style={[styles.statusBadge, { backgroundColor: badge.bg, borderColor: badge.border }]}>
          <Text style={[styles.statusBadgeText, { color: badge.color }]}>{badge.label}</Text>
        </View>
      </View>

      <View style={[styles.provenanceGrid, { borderTopColor: T.borderSubtle }]}>
        <Text style={[styles.provItem, { color: T.textMuted }]}>
          Bot: {bot.botId.slice(0, 8)}
        </Text>
        <Text style={[styles.provItem, { color: T.textMuted }]}>
          SHA: {formatSha256Short(bot.rx5Sha256)}
        </Text>
        <Text style={[styles.provItem, { color: T.textMuted }]}>
          Rev: #{bot.entityRev}
        </Text>
        {bot.runnerEpoch !== null && (
          <Text style={[styles.provItem, { color: T.textMuted }]}>
            Epoch: #{bot.runnerEpoch}
          </Text>
        )}
      </View>

      {bot.errorReason !== null && (
        <View style={[styles.inlineAlert, { backgroundColor: T.downGlow, borderColor: T.down }]}>
          <Ionicons name="alert-circle-outline" size={15} color={T.down} />
          <Text style={[styles.inlineAlertText, { color: T.down }]}>{bot.errorReason}</Text>
        </View>
      )}

      {!investorReadOnly && (
        <View style={styles.botActionsRow}>
          {!isKilled && (
            <Pressable
              disabled={isBusy}
              onPress={() => onRequestAction(bot, isRunning ? 'stop' : 'start')}
              accessibilityRole="button"
              testID={`algo-bot-toggle-${bot.botId}`}
              style={({ pressed }: { pressed: boolean }) => [
                styles.actionBtn,
                {
                  backgroundColor: isRunning
                    ? pressed ? T.glass3 : T.glass1
                    : pressed ? T.trading.buy.active : T.trading.buy.primary,
                  borderColor: isRunning ? T.border : T.trading.buy.primary,
                  opacity: isBusy ? 0.6 : 1,
                },
              ]}
            >
              {isBusy && (pendingKind === 'start' || pendingKind === 'stop') ? (
                <ActivityIndicator size="small" color={isRunning ? T.text : solidInk} />
              ) : (
                <>
                  <Ionicons
                    name={isRunning ? 'pause-outline' : 'play-outline'}
                    size={15}
                    color={isRunning ? T.text : solidInk}
                  />
                  <Text style={[styles.actionBtnText, { color: isRunning ? T.text : solidInk }]}>
                    {isRunning ? 'Stop' : 'Start'}
                  </Text>
                </>
              )}
            </Pressable>
          )}

          {!isKilled && (
            <Pressable
              disabled={isBusy}
              onPress={() => onRequestAction(bot, 'kill')}
              accessibilityRole="button"
              testID={`algo-bot-kill-${bot.botId}`}
              style={({ pressed }: { pressed: boolean }) => [
                styles.actionBtn,
                {
                  backgroundColor: pressed ? T.downGlow : T.glass1,
                  borderColor: T.down,
                  opacity: isBusy ? 0.6 : 1,
                },
              ]}
            >
              <Ionicons name="power-outline" size={15} color={T.down} />
              <Text style={[styles.actionBtnText, { color: T.down }]}>Kill</Text>
            </Pressable>
          )}

          <Pressable
            disabled={isBusy}
            onPress={() => onRequestAction(bot, 'delete')}
            accessibilityRole="button"
            accessibilityLabel="Delete bot"
            testID={`algo-bot-delete-${bot.botId}`}
            style={({ pressed }: { pressed: boolean }) => [
              styles.iconOnlyBtn,
              {
                backgroundColor: pressed ? T.glass3 : T.glass1,
                borderColor: T.border,
                opacity: isBusy ? 0.6 : 1,
              },
            ]}
          >
            <Ionicons name="trash-outline" size={16} color={T.textMuted} />
          </Pressable>
        </View>
      )}

      {!isRunning && !isKilled && startGateError !== null && !investorReadOnly && (
        <Text style={[styles.gateHintText, { color: T.textMuted }]}>{startGateError}</Text>
      )}
    </View>
  );
}

function LogItemRow({ entry, T }: { entry: AlgoBotLogEntry; T: ThemeColors }) {
  const levelColor =
    entry.level === 'error'
      ? T.down
      : entry.level === 'warn'
        ? T.categories.crypto
        : T.up;

  return (
    <View style={[styles.logRow, { backgroundColor: T.glass2, borderColor: T.border }]}>
      <View style={styles.logTop}>
        <Text style={[styles.logAction, { color: levelColor }]}>{entry.action.toUpperCase()}</Text>
        <Text style={[styles.logTime, { color: T.textDimmed }]}>
          {entry.timestamp.replace('T', ' ').slice(0, 19)} UTC
        </Text>
      </View>
      <Text style={[styles.logMsg, { color: T.text }]}>{entry.message}</Text>
      {(entry.botId || entry.rx5Sha256 || entry.magicNumber !== null || entry.entityRev !== null) && (
        <Text style={[styles.logProv, { color: T.textMuted }]}>
          {entry.botId ? `bot:${entry.botId.slice(0, 8)} ` : ''}
          {entry.scriptId ? `script:${entry.scriptId.slice(0, 8)} ` : ''}
          {entry.rx5Sha256 ? `sha:${formatSha256Short(entry.rx5Sha256)} ` : ''}
          {entry.magicNumber !== null ? `magic:#${entry.magicNumber} ` : ''}
          {entry.entityRev !== null ? `rev:#${entry.entityRev} ` : ''}
          {entry.runnerEpoch !== null ? `epoch:#${entry.runnerEpoch}` : ''}
        </Text>
      )}
    </View>
  );
}

export const AlgoBotsScreenInner = React.memo(function AlgoBotsScreenInner({
  isScreenFocused = true,
  onOpenBacktestReport,
  onBack,
}: AlgoBotsScreenProps) {
  const T = useTheme({ active: isScreenFocused });
  const isDark = useIsDarkTheme({ active: isScreenFocused });
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const brokerId = useUserPreferences((s) => s.brokerId);
  const brokerServerUrl = useUserPreferences((s) => s.brokerServerUrl);
  const accountType = useUserPreferences((s) => s.accountType);
  const isDemoAccount = useUserPreferences((s) => s.isDemoAccount);
  const accountDetails = useUserPreferences((s) => s.accountDetails);

  const workspace = useSyncExternalStore(
    algoBotsWorkspaceClient.subscribe,
    algoBotsWorkspaceClient.getSnapshot,
    algoBotsWorkspaceClient.getSnapshot,
  );

  const [sectionTab, setSectionTab] = useState<BotsSectionTab>('bots');
  const [statusFilter, setStatusFilter] = useState<BotStatusFilter>('all');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmState | null>(null);
  const [waiverChecked, setWaiverChecked] = useState(false);
  const [reportsOverlayVisible, setReportsOverlayVisible] = useState(false);

  const subscriberRef = useRef<BinaryTradeEventSubscriber | null>(null);

  const syncRuntimeScope = useCallback(() => {
    registerAlgoBotsRuntimeAdapter({ transport: mobileRuntimeTransport });
    const nextScope = resolveActiveMobileScope({
      isLoggedIn,
      brokerId,
      brokerServerUrl,
      accountType,
      isDemoAccount,
      accountDetails,
    });
    algoBotsWorkspaceClient.setScope(nextScope);
    return nextScope;
  }, [accountDetails, accountType, brokerId, brokerServerUrl, isDemoAccount, isLoggedIn]);

  useEffect(() => {
    syncRuntimeScope();
    const unsub = subscribeActiveBrokerSession(() => {
      const updatedScope = syncRuntimeScope();
      if (isScreenFocused && updatedScope) {
        void algoBotsWorkspaceClient.loadSnapshot().catch(() => {});
        void algoBotsWorkspaceClient.fetchConsent().catch(() => {});
      }
    });
    return unsub;
  }, [isScreenFocused, syncRuntimeScope]);

  // Initial load + EventKind=8 stream + focus-gated catch-up polling.
  useEffect(() => {
    const activeScope = syncRuntimeScope();
    if (!isScreenFocused || !activeScope) {
      subscriberRef.current?.stop(false);
      return;
    }

    void algoBotsWorkspaceClient.loadSnapshot().catch(() => {});
    void algoBotsWorkspaceClient.fetchConsent().catch(() => {});

    const capture = captureActiveBrokerSession();
    const localOrigin = resolveLocalBridgeOrigin(activeScope.apiBase);
    if (capture && localOrigin) {
      if (!subscriberRef.current) {
        subscriberRef.current = new BinaryTradeEventSubscriber();
      }
      subscriberRef.current.start({
        apiBase: activeScope.apiBase || localOrigin,
        accountLogin: String(activeScope.accountLogin),
        accessToken: capture.credentials.accessToken,
        onPayload: (payload) => {
          algoBotsWorkspaceClient.applyRealtimeMessage(payload);
        },
      });
    } else {
      subscriberRef.current?.stop(false);
    }

    const pollTimer = setInterval(() => {
      void algoBotsWorkspaceClient.pullChanges().catch(() => {});
    }, CHANGES_POLL_INTERVAL_MS);

    return () => {
      clearInterval(pollTimer);
      subscriberRef.current?.stop(false);
    };
  }, [isScreenFocused, syncRuntimeScope]);

  const handleBack = useCallback(() => {
    if (onBack) {
      onBack();
      return;
    }
    safeRouterBack(router, '/');
  }, [onBack]);

  const handleRefresh = useCallback(() => {
    algoBotsWorkspaceClient.clearError();
    void algoBotsWorkspaceClient.loadSnapshot().catch(() => {});
    void algoBotsWorkspaceClient.fetchConsent().catch(() => {});
  }, []);

  const handleOpenReports = useCallback(() => {
    if (onOpenBacktestReport) {
      onOpenBacktestReport();
      return;
    }
    setReportsOverlayVisible(true);
  }, [onOpenBacktestReport]);

  const handleRequestAction = useCallback((bot: AlgoBotInstance, kind: AlgoBotAction | 'delete') => {
    if (kind === 'start' && workspace.consent.status !== 'accepted') {
      const gate = algoBotsWorkspaceClient.canStartBotCheck();
      if (gate.reason?.code === 'CONSENT_REQUIRED') {
        setWaiverChecked(false);
        algoBotsWorkspaceClient.openConsentModal(bot.botId);
        return;
      }
    }
    setPendingConfirm({ bot, kind });
  }, [workspace.consent.status]);

  const handleConfirmAction = useCallback(async () => {
    if (!pendingConfirm) return;
    const { bot, kind } = pendingConfirm;
    setPendingConfirm(null);
    try {
      if (kind === 'delete') {
        await algoBotsWorkspaceClient.deleteBot(bot.botId);
      } else {
        await algoBotsWorkspaceClient.transitionBot(bot.botId, kind);
      }
    } catch {
      // Errors surface via `workspace.lastError` or consent modal.
    }
  }, [pendingConfirm]);

  const handleOpenWaiver = useCallback(() => {
    setWaiverChecked(false);
    algoBotsWorkspaceClient.openConsentModal(null);
  }, []);

  const handleSubmitConsent = useCallback(async () => {
    try {
      await algoBotsWorkspaceClient.submitConsent(waiverChecked);
      setWaiverChecked(false);
    } catch {
      // Inline error rendered from `workspace.consent.error`.
    }
  }, [waiverChecked]);

  const filteredBots = useMemo(() => {
    if (statusFilter === 'all') return workspace.bots;
    if (statusFilter === 'running') return workspace.bots.filter((b) => b.status === 'running');
    if (statusFilter === 'stopped') return workspace.bots.filter((b) => b.status === 'stopped');
    return workspace.bots.filter(
      (b) => b.status === 'paused_divergence' || b.status === 'circuit_open' || b.status === 'killed',
    );
  }, [statusFilter, workspace.bots]);

  const startGate = useMemo(() => {
    const scope = workspace.scope;
    if (!scope) return null;
    if (!workspace.consent.algoLiveAccountsEnabled && !scope.algoLiveAccountsEnabled && scope.accountType !== 'demo') {
      return 'Live accounts blocked (Demo-only policy).';
    }
    if (workspace.consent.status !== 'accepted') {
      return 'Requires e-Consent risk waiver before starting.';
    }
    return null;
  }, [workspace.consent.algoLiveAccountsEnabled, workspace.consent.status, workspace.scope]);

  const solidInk = isDark ? T.text : T.bgSecondary;
  const demoOnlyEnabled = !workspace.consent.algoLiveAccountsEnabled && !workspace.scope?.algoLiveAccountsEnabled;
  const liveAccountBlocked =
    demoOnlyEnabled &&
    workspace.scope !== null &&
    workspace.scope.accountType !== 'demo';

  return (
    <Screen style={{ backgroundColor: T.bg }}>
      {/* Top Navigation & Sync Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 8) + 6,
            backgroundColor: T.bg,
            borderBottomColor: T.borderSubtle,
          },
        ]}
      >
        <Pressable
          onPress={handleBack}
          hitSlop={12}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="chevron-back" size={24} color={T.text} />
        </Pressable>

        <View style={styles.headerCenter}>
          <Text numberOfLines={1} style={[styles.headerTitle, { color: T.text }]}>
            {t('Algo Bots')}
          </Text>
          <Text numberOfLines={1} style={[styles.headerSub, { color: T.textMuted }]}>
            {workspace.scope
              ? `${workspace.scope.brokerId} · #${workspace.scope.accountLogin} · rev #${workspace.revision}`
              : 'Not connected'}
          </Text>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={handleOpenReports}
            style={[styles.headerPillBtn, { backgroundColor: T.glass1, borderColor: T.border }]}
            accessibilityRole="button"
            accessibilityLabel="Backtest Reports"
            testID="algo-bots-open-reports"
          >
            <Ionicons name="bar-chart-outline" size={16} color={T.accent} />
            <Text style={[styles.headerPillBtnText, { color: T.accent }]}>Reports</Text>
          </Pressable>

          <Pressable
            onPress={handleRefresh}
            disabled={!workspace.scope || workspace.syncing}
            style={[styles.iconHeaderBtn, { backgroundColor: T.glass1, borderColor: T.border }]}
            accessibilityRole="button"
            accessibilityLabel="Sync workspace"
          >
            {workspace.syncing ? (
              <ActivityIndicator size="small" color={T.accent} />
            ) : (
              <Ionicons name="refresh-outline" size={18} color={T.text} />
            )}
          </Pressable>
        </View>
      </View>

      {!workspace.scope ? (
        <View style={styles.emptyWrap}>
          <View style={[styles.emptyCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
            <Ionicons name="hardware-chip-outline" size={34} color={T.textMuted} />
            <Text style={[styles.emptyTitle, { color: T.text }]}>Sign In Required</Text>
            <Text style={[styles.emptyBody, { color: T.textSub }]}>
              Connect an authenticated broker account to control live & demo automated bots synced from Desktop and Web.
            </Text>
          </View>
        </View>
      ) : (
        <ScrollView
          style={styles.flexOne}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, 16) + 20 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
        >
          {/* Policy, Investor & e-Consent Status Strip */}
          <View style={styles.bannerStack}>
            {demoOnlyEnabled && (
              <View
                testID="algo-demo-only-banner"
                style={[
                  styles.policyCard,
                  {
                    backgroundColor: liveAccountBlocked ? T.downGlow : T.glass1,
                    borderColor: liveAccountBlocked ? T.down : T.categories.crypto,
                  },
                ]}
              >
                <Ionicons
                  name={liveAccountBlocked ? 'warning-outline' : 'flask-outline'}
                  size={18}
                  color={liveAccountBlocked ? T.down : T.categories.crypto}
                />
                <View style={styles.flexShrinkOne}>
                  <Text style={[styles.policyTitle, { color: liveAccountBlocked ? T.down : T.categories.crypto }]}>
                    {liveAccountBlocked ? 'Live Real-Money Bots Disabled' : 'Demo-Only Algo Mode Active'}
                  </Text>
                  <Text style={[styles.policyBody, { color: T.textSub }]}>
                    {liveAccountBlocked
                      ? 'Broker policy currently restricts automated bots to Demo accounts only. You may monitor, stop, or kill existing bots, or switch to a Demo account.'
                      : 'Automated bot execution is enabled for verified Demo accounts. Bridge sync endpoint: ' + workspace.syncOriginLabel}
                  </Text>
                </View>
              </View>
            )}

            {workspace.scope.investor && (
              <View style={[styles.policyCard, { backgroundColor: T.glass1, borderColor: T.border }]}>
                <Ionicons name="eye-outline" size={18} color={T.textSub} />
                <View style={styles.flexShrinkOne}>
                  <Text style={[styles.policyTitle, { color: T.text }]}>Investor Read-Only Session</Text>
                  <Text style={[styles.policyBody, { color: T.textMuted }]}>
                    Start, Stop, Kill, Delete, and Consent changes are disabled for investor passwords.
                  </Text>
                </View>
              </View>
            )}

            <View
              testID="algo-consent-status-card"
              style={[
                styles.consentBanner,
                {
                  backgroundColor: workspace.consent.status === 'accepted' ? T.upGlow : T.downGlow,
                  borderColor: workspace.consent.status === 'accepted' ? T.up : T.down,
                },
              ]}
            >
              <View style={styles.consentRowLeft}>
                <Ionicons
                  name={workspace.consent.status === 'accepted' ? 'checkmark-circle-outline' : 'document-text-outline'}
                  size={18}
                  color={workspace.consent.status === 'accepted' ? T.up : T.down}
                />
                <View style={styles.flexShrinkOne}>
                  <Text
                    style={[
                      styles.policyTitle,
                      { color: workspace.consent.status === 'accepted' ? T.up : T.down },
                    ]}
                  >
                    {workspace.consent.status === 'accepted'
                      ? `e-Consent Verified (${workspace.consent.waiverVersion})`
                      : 'e-Consent Risk Waiver Required'}
                  </Text>
                  <Text style={[styles.policyBody, { color: T.textSub }]}>
                    {workspace.consent.status === 'accepted'
                      ? `Acknowledged ${workspace.consent.acceptedAt ? workspace.consent.acceptedAt.slice(0, 10) : 'on account'}`
                      : 'Sign the automated trading risk disclosure before starting bots.'}
                  </Text>
                </View>
              </View>

              {workspace.consent.status !== 'accepted' && !workspace.scope.investor && (
                <Pressable
                  onPress={handleOpenWaiver}
                  testID="algo-open-consent-btn"
                  style={[styles.signWaiverBtn, { backgroundColor: T.trading.sell.primary }]}
                >
                  <Text style={[styles.signWaiverBtnText, { color: solidInk }]}>Sign Waiver</Text>
                </Pressable>
              )}
            </View>

            {workspace.lastError !== null && (
              <View style={[styles.errorCard, { backgroundColor: T.downGlow, borderColor: T.down }]}>
                <View style={styles.flexShrinkOne}>
                  <Text style={[styles.policyTitle, { color: T.down }]}>
                    {workspace.lastError.code}
                    {workspace.lastError.currentEntityRev !== undefined
                      ? ` (Server rev #${workspace.lastError.currentEntityRev})`
                      : ''}
                  </Text>
                  <Text style={[styles.policyBody, { color: T.text }]}>{workspace.lastError.message}</Text>
                </View>
                <Pressable onPress={() => algoBotsWorkspaceClient.clearError()} hitSlop={8}>
                  <Ionicons name="close" size={18} color={T.down} />
                </Pressable>
              </View>
            )}
          </View>

          {/* Main Section Segmented Tabs: Bots vs Logs */}
          <View style={[styles.segmentedBar, { backgroundColor: T.glass1, borderColor: T.border }]}>
            <Pressable
              onPress={() => setSectionTab('bots')}
              style={[styles.segmentBtn, sectionTab === 'bots' && { backgroundColor: T.trading.buy.primary }]}
            >
              <Text style={[styles.segmentText, { color: sectionTab === 'bots' ? solidInk : T.textSub }]}>
                Bots ({workspace.bots.length})
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setSectionTab('logs')}
              style={[styles.segmentBtn, sectionTab === 'logs' && { backgroundColor: T.trading.buy.primary }]}
            >
              <Text style={[styles.segmentText, { color: sectionTab === 'logs' ? solidInk : T.textSub }]}>
                Logs & Provenance ({workspace.logs.length})
              </Text>
            </Pressable>
          </View>

          {sectionTab === 'bots' ? (
            <>
              {/* Filter Chips */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                style={styles.filterStrip}
              >
                {(['all', 'running', 'stopped', 'alerts'] as const).map((key) => {
                  const active = statusFilter === key;
                  const label =
                    key === 'all'
                      ? 'All'
                      : key === 'running'
                        ? 'Running'
                        : key === 'stopped'
                          ? 'Stopped'
                          : 'Paused / Killed';
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setStatusFilter(key)}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: active ? T.accentGlow : T.glass1,
                          borderColor: active ? T.accent : T.border,
                        },
                      ]}
                    >
                      <Text style={[styles.filterChipText, { color: active ? T.accent : T.textSub }]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {filteredBots.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
                  <Ionicons name="hardware-chip-outline" size={30} color={T.textMuted} />
                  <Text style={[styles.emptyTitle, { color: T.text }]}>
                    {workspace.bots.length === 0 ? 'No Synced Algo Bots' : 'No Bots Match Filter'}
                  </Text>
                  <Text style={[styles.emptyBody, { color: T.textSub }]}>
                    {workspace.bots.length === 0
                      ? 'Deploy an `.orrnn` / `.rx5` strategy from Desktop or Web Terminal on this same account; it appears here automatically via EventKind=8 sync.'
                      : 'Select "All" above to view every bot on this account.'}
                  </Text>
                </View>
              ) : (
                <View style={styles.listStack}>
                  {filteredBots.map((bot) => (
                    <BotStatusCard
                      key={bot.botId}
                      bot={bot}
                      pendingKind={workspace.pendingBotIds[bot.botId]}
                      investorReadOnly={workspace.scope?.investor ?? false}
                      startGateError={startGate}
                      T={T}
                      isDark={isDark}
                      onRequestAction={handleRequestAction}
                    />
                  ))}
                </View>
              )}
            </>
          ) : (
            <View style={styles.listStack}>
              <SectionHeader title="Execution & Sync Audit Trail" rightLabel={`Rev #${workspace.revision}`} />
              {workspace.logs.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
                  <Text style={[styles.emptyBody, { color: T.textMuted }]}>No sync or control events recorded yet in this session.</Text>
                </View>
              ) : (
                workspace.logs.map((entry) => <LogItemRow key={entry.id} entry={entry} T={T} />)
              )}
            </View>
          )}
        </ScrollView>
      )}

      {/* Confirmation Dialog for Start / Stop / Kill / Delete */}
      <Modal
        {...OVERLAY_MODAL_PROPS}
        visible={pendingConfirm !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPendingConfirm(null)}
      >
        <View style={[styles.dialogOverlay, { backgroundColor: T.glass3 }]}>
          <View style={[styles.dialogCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
            <View style={styles.dialogHeader}>
              <Ionicons
                name={
                  pendingConfirm?.kind === 'start'
                    ? 'play-circle-outline'
                    : pendingConfirm?.kind === 'kill' || pendingConfirm?.kind === 'delete'
                      ? 'warning-outline'
                      : 'pause-circle-outline'
                }
                size={22}
                color={
                  pendingConfirm?.kind === 'start' ? T.trading.buy.primary : T.down
                }
              />
              <Text style={[styles.dialogTitle, { color: T.text }]}>
                {pendingConfirm?.kind === 'start'
                  ? 'Start Algo Bot?'
                  : pendingConfirm?.kind === 'stop'
                    ? 'Stop Algo Bot?'
                    : pendingConfirm?.kind === 'kill'
                      ? 'Permanently Kill Bot?'
                      : 'Delete Bot & Tombstone?'}
              </Text>
            </View>

            {pendingConfirm && (
              <Text style={[styles.dialogBody, { color: T.textSub }]}>
                {pendingConfirm.kind === 'kill'
                  ? `Killing "${pendingConfirm.bot.scriptName}" (${pendingConfirm.bot.symbol}) issues an immediate Kill Switch across Desktop, Web, and server workers. Killed bots cannot be restarted.`
                  : pendingConfirm.kind === 'delete'
                    ? `Deleting "${pendingConfirm.bot.scriptName}" (${pendingConfirm.bot.symbol}) stops execution if active and tombstones bot ${pendingConfirm.bot.botId.slice(0, 8)} across all devices.`
                    : `Confirm ${pendingConfirm.kind.toUpperCase()} for "${pendingConfirm.bot.scriptName}" (${pendingConfirm.bot.symbol} · ${pendingConfirm.bot.timeframe}) at entity_rev #${pendingConfirm.bot.entityRev}.`}
              </Text>
            )}

            <View style={styles.dialogActions}>
              <Pressable
                onPress={() => setPendingConfirm(null)}
                style={[styles.dialogBtn, { backgroundColor: T.glass1, borderColor: T.border }]}
              >
                <Text style={[styles.dialogBtnText, { color: T.text }]}>{t('Cancel')}</Text>
              </Pressable>
              <Pressable
                onPress={handleConfirmAction}
                testID="algo-confirm-action-btn"
                style={[
                  styles.dialogBtn,
                  {
                    backgroundColor:
                      pendingConfirm?.kind === 'start'
                        ? T.trading.buy.primary
                        : T.trading.sell.primary,
                    borderColor:
                      pendingConfirm?.kind === 'start'
                        ? T.trading.buy.primary
                        : T.trading.sell.primary,
                  },
                ]}
              >
                <Text style={[styles.dialogBtnText, { color: solidInk }]}>
                  {pendingConfirm?.kind.toUpperCase()}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Mandatory e-Consent Risk Waiver Modal (STEP-24) */}
      <Modal
        {...OVERLAY_MODAL_PROPS}
        visible={workspace.consentModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => algoBotsWorkspaceClient.closeConsentModal()}
      >
        <View style={[styles.dialogOverlay, { backgroundColor: T.glass3 }]}>
          <View style={[styles.dialogCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
            <View style={styles.dialogHeader}>
              <Ionicons name="shield-checkmark-outline" size={22} color={T.accent} />
              <Text style={[styles.dialogTitle, { color: T.text }]}>
                Algo Trading Risk Waiver ({workspace.consent.waiverVersion})
              </Text>
            </View>

            <ScrollView
              style={styles.waiverScroll}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
            >
              {(workspace.consent.waiverText
                ? [workspace.consent.waiverText]
                : ALGO_RISK_WAIVER_CLAUSES
              ).map((clause, index) => (
                <Text key={index} style={[styles.waiverClause, { color: T.textSub }]}>
                  • {clause}
                </Text>
              ))}
            </ScrollView>

            <Pressable
              onPress={() => setWaiverChecked((prev) => !prev)}
              testID="algo-consent-checkbox"
              accessibilityRole="checkbox"
              accessibilityState={{ checked: waiverChecked }}
              style={[styles.checkboxRow, { backgroundColor: T.glass1, borderColor: T.border }]}
            >
              <Ionicons
                name={waiverChecked ? 'checkbox' : 'square-outline'}
                size={22}
                color={waiverChecked ? T.accent : T.textMuted}
              />
              <Text style={[styles.checkboxLabel, { color: T.text }]}>
                I acknowledge all automated trading risks and accept responsibility for bot execution.
              </Text>
            </Pressable>

            {workspace.consent.error !== null && (
              <Text style={[styles.waiverError, { color: T.down }]}>{workspace.consent.error}</Text>
            )}

            <View style={styles.dialogActions}>
              <Pressable
                onPress={() => algoBotsWorkspaceClient.closeConsentModal()}
                disabled={workspace.consent.submitting}
                style={[styles.dialogBtn, { backgroundColor: T.glass1, borderColor: T.border }]}
              >
                <Text style={[styles.dialogBtnText, { color: T.text }]}>{t('Cancel')}</Text>
              </Pressable>

              <Pressable
                onPress={handleSubmitConsent}
                disabled={!waiverChecked || workspace.consent.submitting}
                testID="algo-consent-submit-btn"
                style={[
                  styles.dialogBtn,
                  {
                    backgroundColor: T.trading.buy.primary,
                    borderColor: T.trading.buy.primary,
                    opacity: !waiverChecked || workspace.consent.submitting ? 0.45 : 1,
                  },
                ]}
              >
                {workspace.consent.submitting ? (
                  <ActivityIndicator size="small" color={solidInk} />
                ) : (
                  <Text style={[styles.dialogBtnText, { color: solidInk }]}>Accept & Enable</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Built-in Backtest Report Viewer Overlay when parent route doesn't override */}
      <Modal
        {...OVERLAY_MODAL_PROPS}
        visible={reportsOverlayVisible}
        animationType="slide"
        onRequestClose={() => setReportsOverlayVisible(false)}
      >
        <BacktestReportViewerScreenInner
          isScreenFocused={reportsOverlayVisible && isScreenFocused}
          onBack={() => setReportsOverlayVisible(false)}
        />
      </Modal>
    </Screen>
  );
});

export function AlgoBotsScreen(props: AlgoBotsScreenProps) {
  const navFocused = useIsFocused();
  return <AlgoBotsScreenInner {...props} isScreenFocused={props.isScreenFocused ?? navFocused} />;
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  flexShrinkOne: { flex: 1, minWidth: 0 },
  header: {
    minHeight: 60,
    paddingHorizontal: spacing.md,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
    paddingHorizontal: spacing.sm,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  headerSub: {
    fontSize: 11,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  headerPillBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  iconHeaderBtn: {
    width: 34,
    height: 34,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  emptyWrap: {
    flex: 1,
    padding: spacing.lg,
    justifyContent: 'center',
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  bannerStack: {
    gap: spacing.sm,
  },
  policyCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: 7,
    padding: spacing.sm,
  },
  policyTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  policyBody: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  consentBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: 7,
    padding: spacing.sm,
  },
  consentRowLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  signWaiverBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 6,
  },
  signWaiverBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: 7,
    padding: spacing.sm,
  },
  segmentedBar: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 7,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
  },
  filterStrip: {
    flexGrow: 0,
  },
  filterChip: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: spacing.sm,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  listStack: {
    gap: spacing.sm,
  },
  botCard: {
    borderWidth: 1,
    borderRadius: 7,
    padding: spacing.md,
    gap: spacing.sm,
  },
  botCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  botTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  botSubtitle: {
    fontSize: 12,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  statusBadge: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  provenanceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
  },
  provItem: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  inlineAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  inlineAlertText: {
    flex: 1,
    fontSize: 12,
  },
  botActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  actionBtn: {
    flex: 1,
    minHeight: 36,
    borderWidth: 1,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  iconOnlyBtn: {
    width: 38,
    height: 36,
    borderWidth: 1,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gateHintText: {
    fontSize: 11,
  },
  logRow: {
    borderWidth: 1,
    borderRadius: 6,
    padding: spacing.sm,
    gap: 4,
  },
  logTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logAction: {
    fontSize: 11,
    fontWeight: '700',
  },
  logTime: {
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  logMsg: {
    fontSize: 12,
    lineHeight: 17,
  },
  logProv: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  dialogOverlay: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  dialogCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: spacing.lg,
    gap: spacing.md,
  },
  dialogHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  dialogTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
  },
  dialogBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  dialogActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  dialogBtn: {
    flex: 1,
    minHeight: 40,
    borderWidth: 1,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  waiverScroll: {
    maxHeight: 170,
  },
  waiverClause: {
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 6,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: 6,
    padding: spacing.sm,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '500',
  },
  waiverError: {
    fontSize: 12,
    fontWeight: '600',
  },
});
