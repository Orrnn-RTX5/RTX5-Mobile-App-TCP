// ============================================================================
// FILE: src/features/mail/MailboxScreen.tsx
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Implements the live Broker Mailbox screen (`GET /api/v2/mail`, mark read,
//   reply, and delete) with clean unauthenticated, empty, loading, error, and
//   unavailable states and zero mock data.
// ============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  deleteMail,
  listMail,
  MailServiceUnavailableError,
  MailUnauthenticatedError,
  markMailRead,
  replyMail,
  type MailMessage,
} from '../../api/mail';
import { useTranslation } from '../../i18n/useTranslation';
import {
  getActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../../state/activeBrokerSession';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { hideSidebarDestination } from '../../ui/components/sidebarDestinationHostController';
import { GLight, type ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import { useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';
import { hasAuthenticatedAccountSession } from '../settings/accountConnectionStatus';

const MAILBOX_FOCUS_TTL_MS = 60_000;
const MAILBOX_PREVIEW_MAX_CHARS = 200;
const BACK_HIT_SLOP = { top: 16, bottom: 16, left: 16, right: 16 } as const;

type MailboxViewState =
  | { kind: 'unauthenticated' }
  | { kind: 'loading' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; cacheNamespace: string; messages: MailMessage[] };

const getActiveMailboxCacheNamespace = (): string =>
  getActiveBrokerSession()?.cacheNamespace ?? '';

interface MailboxRowModel {
  message: MailMessage;
  preview: string;
  formattedTime: string;
}

const EMPTY_MAILBOX_ROWS: MailboxRowModel[] = [];
const mailboxRowModelCache = new WeakMap<MailMessage, MailboxRowModel>();

const formatMailTimestamp = (timestampSeconds: number): string => {
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) {
    return '';
  }

  const date = new Date(timestampSeconds * 1000);
  if (!Number.isFinite(date.getTime())) {
    return '';
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
};

const buildMailPreview = (body: string): string => {
  if (!body) return '';
  if (body.length <= MAILBOX_PREVIEW_MAX_CHARS) return body;
  return `${body.slice(0, MAILBOX_PREVIEW_MAX_CHARS).trimEnd()}…`;
};

const toMailboxRowModel = (message: MailMessage): MailboxRowModel => {
  const cached = mailboxRowModelCache.get(message);
  if (cached) return cached;
  const model: MailboxRowModel = {
    message,
    preview: buildMailPreview(message.body),
    formattedTime: formatMailTimestamp(message.timestamp),
  };
  mailboxRowModelCache.set(message, model);
  return model;
};

const buildMailboxRowModels = (messages: MailMessage[]): MailboxRowModel[] => {
  if (messages.length === 0) return EMPTY_MAILBOX_ROWS;
  const rows = new Array<MailboxRowModel>(messages.length);
  for (let i = 0; i < messages.length; i += 1) {
    rows[i] = toMailboxRowModel(messages[i]);
  }
  return rows;
};

const mergeMailboxMessages = (
  previous: MailMessage[],
  incoming: MailMessage[],
): MailMessage[] => {
  if (previous.length === 0) return incoming;
  const prevById = new Map<string, MailMessage>();
  for (let i = 0; i < previous.length; i += 1) {
    prevById.set(previous[i].id, previous[i]);
  }

  let allSame = previous.length === incoming.length;
  const merged = new Array<MailMessage>(incoming.length);
  for (let i = 0; i < incoming.length; i += 1) {
    const nextItem = incoming[i];
    const prevItem = prevById.get(nextItem.id);
    const reused =
      prevItem !== undefined
      && prevItem.timestamp === nextItem.timestamp
      && prevItem.read === nextItem.read
      && prevItem.subject === nextItem.subject
      && prevItem.from === nextItem.from
      && prevItem.body === nextItem.body
        ? prevItem
        : nextItem;
    merged[i] = reused;
    if (allSame && reused !== previous[i]) {
      allSame = false;
    }
  }
  return allSame ? previous : merged;
};

const formatReplySubject = (subject: string): string => {
  const trimmed = subject.trim();
  if (!trimmed) return 'Re:';
  return /^re:/i.test(trimmed) ? trimmed : `Re: ${trimmed}`;
};

const mailboxRowKeyExtractor = (item: MailboxRowModel) => String(item.message.id);

export function MailboxScreen() {
  const isScreenFocused = useIsFocused();
  return <MailboxScreenInner isScreenFocused={isScreenFocused} />;
}

export const MailboxScreenInner = memo(function MailboxScreenInner({
  isScreenFocused,
}: {
  isScreenFocused: boolean;
}) {
  const T = useTheme({ active: isScreenFocused });
  const isDark = useIsDarkTheme({ active: isScreenFocused });
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const brokerId = useUserPreferences((s) => s.brokerId);
  const accountDetails = useUserPreferences((s) => s.accountDetails);
  const isAccountConnected = hasAuthenticatedAccountSession(isLoggedIn, accountDetails);
  const activeCacheNamespace = useSyncExternalStore(
    subscribeActiveBrokerSession,
    getActiveMailboxCacheNamespace,
    getActiveMailboxCacheNamespace,
  );
  const accountScopeKey =
    activeCacheNamespace ||
    (isAccountConnected ? `${brokerId}:${String(accountDetails?.id ?? '')}` : '');

  const [viewState, setViewState] = useState<MailboxViewState>(() =>
    isAccountConnected ? { kind: 'loading' } : { kind: 'unauthenticated' },
  );
  const [selectedMailId, setSelectedMailId] = useState<string | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const viewStateKindRef = useRef<MailboxViewState['kind']>(viewState.kind);
  viewStateKindRef.current = viewState.kind;
  const activeScopeKeyRef = useRef(accountScopeKey);
  activeScopeKeyRef.current = accountScopeKey;
  const prevAccountScopeKeyRef = useRef(accountScopeKey);
  const lastFetchedAtRef = useRef(0);
  const lastFetchedAccountKeyRef = useRef('');

  const styles = useMemo(
    () => getCachedMailboxStyles(T, isDark, insets.top, insets.bottom, insets.left, insets.right),
    [T, isDark, insets.top, insets.bottom, insets.left, insets.right],
  );

  // Synchronously clear all mail, selection, reply, and feedback state whenever
  // the active account cacheNamespace changes so Account A's mail can never
  // render, merge, or leak into Account B.
  const resetAccountMailboxState = useCallback((connected: boolean) => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    lastFetchedAtRef.current = 0;
    lastFetchedAccountKeyRef.current = '';
    setSelectedMailId(null);
    setReplyOpen(false);
    setActionBusy(false);
    setActionFeedback(null);
    setViewState(connected ? { kind: 'loading' } : { kind: 'unauthenticated' });
  }, []);

  const loadInbox = useCallback(async (showSpinner = true, options?: { force?: boolean }) => {
    const requestScopeKey = accountScopeKey;
    const requestCacheNamespace = activeCacheNamespace || undefined;

    if (!isAccountConnected || !requestScopeKey) {
      resetAccountMailboxState(false);
      return;
    }

    const accountChanged = lastFetchedAccountKeyRef.current !== requestScopeKey;
    const force = options?.force ?? true;
    const now = Date.now();
    if (
      !force
      && !accountChanged
      && viewStateKindRef.current === 'ready'
      && now - lastFetchedAtRef.current < MAILBOX_FOCUS_TTL_MS
    ) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (accountChanged) {
      lastFetchedAtRef.current = 0;
      setSelectedMailId(null);
      setReplyOpen(false);
      setActionFeedback(null);
      setViewState({ kind: 'loading' });
    } else if (showSpinner) {
      setViewState((current) =>
        current.kind === 'ready' && current.cacheNamespace === requestScopeKey
          ? current
          : { kind: 'loading' },
      );
    }

    try {
      const messages = await listMail({
        signal: controller.signal,
        ...(requestCacheNamespace ? { cacheNamespace: requestCacheNamespace } : {}),
      });
      if (controller.signal.aborted || activeScopeKeyRef.current !== requestScopeKey) return;
      lastFetchedAtRef.current = Date.now();
      lastFetchedAccountKeyRef.current = requestScopeKey;
      setViewState((current) => {
        if (current.kind === 'ready' && current.cacheNamespace === requestScopeKey) {
          const merged = mergeMailboxMessages(current.messages, messages);
          if (merged === current.messages) {
            return current;
          }
          return { kind: 'ready', cacheNamespace: requestScopeKey, messages: merged };
        }
        return { kind: 'ready', cacheNamespace: requestScopeKey, messages };
      });
    } catch (error) {
      if (controller.signal.aborted || activeScopeKeyRef.current !== requestScopeKey) return;

      if (error instanceof MailUnauthenticatedError) {
        lastFetchedAtRef.current = 0;
        setViewState({ kind: 'unauthenticated' });
        return;
      }

      if (error instanceof MailServiceUnavailableError) {
        setViewState({ kind: 'unavailable', message: error.message });
        return;
      }

      const message = error instanceof Error ? error.message : t('Failed to load mailbox messages.');
      setViewState({ kind: 'error', message });
    }
  }, [accountScopeKey, activeCacheNamespace, isAccountConnected, resetAccountMailboxState, t]);

  useEffect(() => {
    if (prevAccountScopeKeyRef.current !== accountScopeKey) {
      prevAccountScopeKeyRef.current = accountScopeKey;
      resetAccountMailboxState(isAccountConnected);
    }
  }, [accountScopeKey, isAccountConnected, resetAccountMailboxState]);

  useEffect(() => {
    if (!isScreenFocused) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      return;
    }

    if (!isAccountConnected) {
      resetAccountMailboxState(false);
      return;
    }

    void loadInbox(true, { force: false });

    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [isAccountConnected, isScreenFocused, loadInbox, resetAccountMailboxState]);

  // Android hardware Back closes an open reply composer or message detail before navigating back.
  useEffect(() => {
    if (Platform.OS !== 'android' || !isScreenFocused) {
      return undefined;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (replyOpen) {
        setReplyOpen(false);
        return true;
      }
      if (selectedMailId) {
        setSelectedMailId(null);
        setReplyOpen(false);
        setActionFeedback(null);
        return true;
      }
      return false;
    });

    return () => {
      subscription.remove();
    };
  }, [isScreenFocused, replyOpen, selectedMailId]);

  const readyMessages =
    viewState.kind === 'ready' && viewState.cacheNamespace === accountScopeKey
      ? viewState.messages
      : null;

  const listRows = useMemo(
    () => (readyMessages ? buildMailboxRowModels(readyMessages) : EMPTY_MAILBOX_ROWS),
    [readyMessages],
  );

  const selectedMessage = useMemo(() => {
    if (!readyMessages || !selectedMailId) return null;
    return readyMessages.find((item) => item.id === selectedMailId) ?? null;
  }, [readyMessages, selectedMailId]);

  const selectedMessageTime = useMemo(
    () => (selectedMessage && selectedMessage.timestamp > 0 ? formatMailTimestamp(selectedMessage.timestamp) : ''),
    [selectedMessage],
  );

  const initialReplySubject = useMemo(
    () => (selectedMessage ? formatReplySubject(selectedMessage.subject) : ''),
    [selectedMessage],
  );

  const unreadCount = useMemo(() => {
    if (!readyMessages) return 0;
    let count = 0;
    for (let i = 0; i < readyMessages.length; i += 1) {
      if (!readyMessages[i].read) count += 1;
    }
    return count;
  }, [readyMessages]);

  const handleManualRefresh = useCallback(() => {
    setActionFeedback(null);
    void loadInbox(true, { force: true });
  }, [loadInbox]);

  const handlePullRefresh = useCallback(
    () => {
      setActionFeedback(null);
      return loadInbox(false, { force: true });
    },
    [loadInbox],
  );

  const handleDismissFeedback = useCallback(() => {
    setActionFeedback(null);
  }, []);

  const handleToggleReply = useCallback(() => {
    setReplyOpen((open) => !open);
  }, []);

  const handleBack = useCallback(() => {
    if (selectedMessage) {
      setSelectedMailId(null);
      setReplyOpen(false);
      setActionFeedback(null);
      return;
    }

    if (hideSidebarDestination()) {
      return;
    }

    safeRouterBack(router, '/(tabs)/settings');
  }, [selectedMessage]);

  const handleMarkRead = useCallback(async (message: MailMessage) => {
    if (message.read) return;
    const requestScopeKey = activeScopeKeyRef.current;

    setViewState((current) => {
      if (current.kind !== 'ready' || current.cacheNamespace !== requestScopeKey) return current;
      return {
        kind: 'ready',
        cacheNamespace: current.cacheNamespace,
        messages: current.messages.map((item) =>
          item.id === message.id ? { ...item, read: true } : item,
        ),
      };
    });

    try {
      await markMailRead(message.id);
    } catch (error) {
      if (activeScopeKeyRef.current !== requestScopeKey) return;
      setViewState((current) => {
        if (current.kind !== 'ready' || current.cacheNamespace !== requestScopeKey) return current;
        return {
          kind: 'ready',
          cacheNamespace: current.cacheNamespace,
          messages: current.messages.map((item) =>
            item.id === message.id ? { ...item, read: false } : item,
          ),
        };
      });
      setActionFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : t('Unable to mark message as read.'),
      });
    }
  }, [t]);

  const handleOpenMessage = useCallback((message: MailMessage) => {
    setSelectedMailId(message.id);
    setReplyOpen(false);
    setActionFeedback(null);
    if (!message.read) {
      void handleMarkRead(message);
    }
  }, [handleMarkRead]);

  const handleDeleteMessage = useCallback((message: MailMessage) => {
    if (actionBusy) return;
    const requestScopeKey = activeScopeKeyRef.current;
    const executeDelete = async () => {
      if (activeScopeKeyRef.current !== requestScopeKey) return;
      setActionBusy(true);
      setActionFeedback(null);
      try {
        await deleteMail(message.id);
        if (activeScopeKeyRef.current !== requestScopeKey) return;
        setViewState((current) => {
          if (current.kind !== 'ready' || current.cacheNamespace !== requestScopeKey) return current;
          return {
            kind: 'ready',
            cacheNamespace: current.cacheNamespace,
            messages: current.messages.filter((item) => item.id !== message.id),
          };
        });
        if (selectedMailId === message.id) {
          setSelectedMailId(null);
          setReplyOpen(false);
        }
      } catch (error) {
        if (activeScopeKeyRef.current !== requestScopeKey) return;
        const rawMessage =
          error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
            ? (error as { message: string }).message.trim()
            : '';
        setActionFeedback({
          kind: 'error',
          text: rawMessage || t('Failed to delete message.'),
        });
      } finally {
        if (activeScopeKeyRef.current === requestScopeKey) {
          setActionBusy(false);
        }
      }
    };

    Alert.alert(
      t('Delete message'),
      t('Delete this mailbox message?'),
      [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Delete'), style: 'destructive', onPress: () => void executeDelete() },
      ],
    );
  }, [actionBusy, selectedMailId, t]);

  const handleSendReply = useCallback(async (subjectText: string, bodyText: string): Promise<boolean> => {
    if (!selectedMessage || actionBusy) return false;
    const requestScopeKey = activeScopeKeyRef.current;
    const trimmedSubject = subjectText.trim();
    const trimmedBody = bodyText.trim();
    if (!trimmedSubject || !trimmedBody) {
      setActionFeedback({
        kind: 'error',
        text: t('Enter both a subject and a reply message.'),
      });
      return false;
    }

    setActionBusy(true);
    setActionFeedback(null);
    try {
      const result = await replyMail({
        mailId: selectedMessage.id,
        to: selectedMessage.from,
        subject: trimmedSubject,
        body: trimmedBody,
      });
      if (activeScopeKeyRef.current !== requestScopeKey) return false;
      setReplyOpen(false);
      setActionFeedback({
        kind: 'success',
        text: result.message || t('Reply sent.'),
      });
      return true;
    } catch (error) {
      if (activeScopeKeyRef.current !== requestScopeKey) return false;
      setActionFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : t('Failed to send reply.'),
      });
      return false;
    } finally {
      if (activeScopeKeyRef.current === requestScopeKey) {
        setActionBusy(false);
      }
    }
  }, [actionBusy, selectedMessage, t]);

  const feedbackBanner = actionFeedback ? (
    <View
      testID="mailbox-feedback-banner"
      accessibilityRole={actionFeedback.kind === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      style={[
        styles.feedbackBanner,
        actionFeedback.kind === 'error' ? styles.feedbackError : styles.feedbackSuccess,
      ]}
    >
      <Text
        style={[
          styles.feedbackText,
          actionFeedback.kind === 'error'
            ? styles.feedbackErrorText
            : styles.feedbackSuccessText,
        ]}
      >
        {actionFeedback.text}
      </Text>
      <FastPressable
        onPress={handleDismissFeedback}
        hitSlop={8}
        latencyLabel="mailbox.feedback.dismiss"
        accessibilityRole="button"
        accessibilityLabel={t('Dismiss')}
        style={styles.feedbackDismissBtn}
      >
        <Ionicons
          name="close"
          size={16}
          color={actionFeedback.kind === 'error' ? '#EF4444' : '#16A34A'}
        />
      </FastPressable>
    </View>
  ) : null;

  return (
    <Screen style={styles.screen} noBottomInset noSideInset>
      <View style={styles.header}>
        <FastPressable
          onPress={handleBack}
          activateOnPressIn
          unstable_pressDelay={0}
          latencyLabel="mailbox.back"
          hitSlop={BACK_HIT_SLOP}
          style={styles.headerIconBtn}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </FastPressable>

        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {selectedMessage
              ? t('Message')
              : unreadCount > 0
                ? `${t('Mailbox')} (${unreadCount})`
                : t('Mailbox')}
          </Text>
        </View>

        {!selectedMessage && isAccountConnected ? (
          <FastPressable
            onPress={handleManualRefresh}
            latencyLabel="mailbox.refresh"
            hitSlop={12}
            style={styles.headerIconBtn}
            accessibilityRole="button"
            accessibilityLabel={t('Refresh')}
          >
            <Ionicons name="refresh" size={20} color={T.text} />
          </FastPressable>
        ) : (
          <View style={styles.headerRightSpacer} />
        )}
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {viewState.kind === 'unauthenticated' ? (
          <View style={styles.stateContainer}>
            <Ionicons name="lock-closed-outline" size={44} color={T.textMuted} />
            <Text style={styles.stateTitle}>{t('Sign in required')}</Text>
            <Text style={styles.stateSub}>
              {t('Connect a trading account to read and reply to broker mailbox messages.')}
            </Text>
          </View>
        ) : viewState.kind === 'loading' ? (
          <View style={styles.stateContainer}>
            <ActivityIndicator size="large" color={T.accent ?? '#3B82F6'} />
            <Text style={styles.stateSub}>{t('Loading mailbox...')}</Text>
          </View>
        ) : viewState.kind === 'unavailable' ? (
          <View style={styles.stateContainer}>
            <Ionicons name="mail-unread-outline" size={44} color={T.textMuted} />
            <Text style={styles.stateTitle}>{t('Mailbox unavailable')}</Text>
            <Text style={styles.stateSub}>{viewState.message}</Text>
            <FastPressable
              onPress={handleManualRefresh}
              style={styles.retryBtn}
              latencyLabel="mailbox.unavailable.retry"
              accessibilityRole="button"
            >
              <Text style={styles.retryBtnText}>{t('Retry')}</Text>
            </FastPressable>
          </View>
        ) : viewState.kind === 'error' ? (
          <View style={styles.stateContainer}>
            <Ionicons name="alert-circle-outline" size={44} color="#EF4444" />
            <Text style={styles.stateTitle}>{t('Unable to load mailbox')}</Text>
            <Text style={styles.stateSub}>{viewState.message}</Text>
            <FastPressable
              onPress={handleManualRefresh}
              style={styles.retryBtn}
              latencyLabel="mailbox.error.retry"
              accessibilityRole="button"
            >
              <Text style={styles.retryBtnText}>{t('Retry')}</Text>
            </FastPressable>
          </View>
        ) : selectedMessage ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.readerContent}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.card}>
              <Text style={styles.readerSubject}>{selectedMessage.subject}</Text>
              <View style={styles.readerMetaRow}>
                <Text style={styles.readerMetaText}>{selectedMessage.from}</Text>
                {selectedMessageTime ? (
                  <Text style={styles.readerMetaText}>{selectedMessageTime}</Text>
                ) : null}
              </View>
              <View style={styles.divider} />
              <Text style={styles.readerBody}>
                {selectedMessage.body || t('(Empty message)')}
              </Text>
            </View>

            {feedbackBanner}

            <View style={styles.readerActionsRow}>
              <FastPressable
                onPress={handleToggleReply}
                style={[styles.actionBtn, styles.actionPrimary]}
                latencyLabel="mailbox.reply.toggle"
                accessibilityRole="button"
              >
                <Ionicons name="arrow-undo-outline" size={16} color="#FFFFFF" />
                <Text style={styles.actionPrimaryText}>{t('Reply')}</Text>
              </FastPressable>

              {!selectedMessage.read ? (
                <FastPressable
                  onPress={() => void handleMarkRead(selectedMessage)}
                  style={styles.actionBtn}
                  latencyLabel="mailbox.markRead"
                  accessibilityRole="button"
                >
                  <Ionicons name="checkmark-done-outline" size={16} color={T.text} />
                  <Text style={styles.actionSecondaryText}>{t('Mark read')}</Text>
                </FastPressable>
              ) : null}

              <FastPressable
                onPress={() => handleDeleteMessage(selectedMessage)}
                disabled={actionBusy}
                style={[styles.actionBtn, styles.actionDanger]}
                latencyLabel="mailbox.delete"
                accessibilityRole="button"
              >
                <Ionicons name="trash-outline" size={16} color="#EF4444" />
                <Text style={styles.actionDangerText}>{t('Delete')}</Text>
              </FastPressable>
            </View>

            {replyOpen ? (
              <MailboxReplyComposer
                key={`${accountScopeKey}:${selectedMessage.id}`}
                initialSubject={initialReplySubject}
                actionBusy={actionBusy}
                onSendReply={handleSendReply}
                placeholderTextColor={T.textMuted}
                styles={styles}
                t={t}
              />
            ) : null}
          </ScrollView>
        ) : listRows.length === 0 ? (
          <View style={styles.flex}>
            {feedbackBanner ? <View style={styles.listFeedbackWrap}>{feedbackBanner}</View> : null}
            <View style={styles.stateContainer}>
              <Ionicons name="mail-open-outline" size={44} color={T.textMuted} />
              <Text style={styles.stateTitle}>{t('No messages')}</Text>
              <Text style={styles.stateSub}>
                {t('Broker notices and account mailbox messages will appear here.')}
              </Text>
              <FastPressable
                onPress={handleManualRefresh}
                style={styles.retryBtn}
                latencyLabel="mailbox.empty.refresh"
                accessibilityRole="button"
              >
                <Text style={styles.retryBtnText}>{t('Refresh')}</Text>
              </FastPressable>
            </View>
          </View>
        ) : (
          <View style={styles.flex}>
            {feedbackBanner ? <View style={styles.listFeedbackWrap}>{feedbackBanner}</View> : null}
            <MailboxVirtualList
              messages={listRows}
              onOpenMessage={handleOpenMessage}
              onDeleteMessage={handleDeleteMessage}
              onRefreshInbox={handlePullRefresh}
              styles={styles}
              T={T}
              isDark={isDark}
            />
          </View>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
});

const MailboxReplyComposer = memo(function MailboxReplyComposer({
  initialSubject,
  actionBusy,
  onSendReply,
  placeholderTextColor,
  styles,
  t,
}: {
  initialSubject: string;
  actionBusy: boolean;
  onSendReply: (subject: string, body: string) => Promise<boolean>;
  placeholderTextColor: string;
  styles: ReturnType<typeof makeMailboxStyles>;
  t: (key: string) => string;
}) {
  const [replySubject, setReplySubject] = useState(initialSubject);
  const [replyBody, setReplyBody] = useState('');

  useEffect(() => {
    setReplySubject(initialSubject);
    setReplyBody('');
  }, [initialSubject]);

  const handleSubmit = useCallback(() => {
    void onSendReply(replySubject, replyBody).then((sent) => {
      if (sent) {
        setReplyBody('');
      }
    });
  }, [onSendReply, replyBody, replySubject]);

  return (
    <View style={styles.card}>
      <Text style={styles.replyHeading}>{t('Reply')}</Text>
      <TextInput
        value={replySubject}
        onChangeText={setReplySubject}
        placeholder={t('Subject')}
        placeholderTextColor={placeholderTextColor}
        style={styles.input}
      />
      <TextInput
        value={replyBody}
        onChangeText={setReplyBody}
        placeholder={t('Write your reply...')}
        placeholderTextColor={placeholderTextColor}
        multiline
        textAlignVertical="top"
        style={[styles.input, styles.replyBodyInput]}
      />
      <FastPressable
        onPress={handleSubmit}
        disabled={actionBusy}
        style={[styles.sendBtn, actionBusy && styles.sendBtnDisabled]}
        latencyLabel="mailbox.reply.send"
        accessibilityRole="button"
      >
        <Text style={styles.actionPrimaryText}>
          {actionBusy ? t('Sending...') : t('Send Reply')}
        </Text>
      </FastPressable>
    </View>
  );
});

const MailboxListRow = memo(function MailboxListRow({
  item,
  isFirst,
  isLast,
  onOpenMessage,
  onDeleteMessage,
  styles,
  mutedColor,
  deleteLabel,
}: {
  item: MailboxRowModel;
  isFirst: boolean;
  isLast: boolean;
  onOpenMessage: (message: MailMessage) => void;
  onDeleteMessage: (message: MailMessage) => void;
  styles: ReturnType<typeof makeMailboxStyles>;
  mutedColor: string;
  deleteLabel: string;
}) {
  const { message, preview, formattedTime } = item;

  const handlePress = useCallback(() => {
    onOpenMessage(message);
  }, [message, onOpenMessage]);

  const handleDelete = useCallback(() => {
    onDeleteMessage(message);
  }, [message, onDeleteMessage]);

  const resolveRowStyle = useCallback(
    ({ pressed }: { pressed: boolean }) =>
      pressed ? [styles.mailRow, styles.mailRowPressed] : styles.mailRow,
    [styles],
  );

  return (
    <View
      style={[
        styles.rowCardItem,
        isFirst && styles.rowCardItemFirst,
        isLast && styles.rowCardItemLast,
      ]}
    >
      <FastPressable
        onPress={handlePress}
        style={resolveRowStyle}
        latencyLabel="mailbox.message.open"
        accessibilityRole="button"
      >
        <View style={styles.unreadSlot}>
          {!message.read ? <View style={styles.unreadDot} /> : null}
        </View>
        <View style={styles.mailRowMain}>
          <View style={styles.mailRowHeader}>
            <Text
              style={[styles.mailFrom, !message.read && styles.mailUnreadText]}
              numberOfLines={1}
            >
              {message.from}
            </Text>
            <Text style={styles.mailTime} numberOfLines={1}>
              {formattedTime}
            </Text>
          </View>
          <Text
            style={[styles.mailSubject, !message.read && styles.mailUnreadText]}
            numberOfLines={1}
          >
            {message.subject}
          </Text>
          {preview ? (
            <Text style={styles.mailPreview} numberOfLines={2}>
              {preview}
            </Text>
          ) : null}
        </View>
        <FastPressable
          onPress={handleDelete}
          hitSlop={10}
          latencyLabel="mailbox.row.delete"
          style={styles.rowDeleteBtn}
          accessibilityRole="button"
          accessibilityLabel={deleteLabel}
        >
          <Ionicons name="trash-outline" size={17} color={mutedColor} />
        </FastPressable>
      </FastPressable>
      {!isLast ? <View style={styles.divider} /> : null}
    </View>
  );
});

const MailboxVirtualList = memo(function MailboxVirtualList({
  messages,
  onOpenMessage,
  onDeleteMessage,
  onRefreshInbox,
  styles,
  T,
  isDark,
}: {
  messages: MailboxRowModel[];
  onOpenMessage: (message: MailMessage) => void;
  onDeleteMessage: (message: MailMessage) => void;
  onRefreshInbox: () => Promise<void>;
  styles: ReturnType<typeof makeMailboxStyles>;
  T: ThemeColors;
  isDark: boolean;
}) {
  const { t } = useTranslation();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void onRefreshInbox().finally(() => setRefreshing(false));
  }, [onRefreshInbox]);

  const deleteLabel = t('Delete');

  const renderItem = useCallback(
    ({ item, index }: { item: MailboxRowModel; index: number }) => (
      <MailboxListRow
        item={item}
        isFirst={index === 0}
        isLast={index === messages.length - 1}
        onOpenMessage={onOpenMessage}
        onDeleteMessage={onDeleteMessage}
        styles={styles}
        mutedColor={T.textMuted}
        deleteLabel={deleteLabel}
      />
    ),
    [T.textMuted, deleteLabel, messages.length, onDeleteMessage, onOpenMessage, styles],
  );

  return (
    <FlatList
      data={messages}
      keyExtractor={mailboxRowKeyExtractor}
      renderItem={renderItem}
      style={styles.flex}
      contentContainerStyle={styles.listContent}
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      showsVerticalScrollIndicator={false}
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      updateCellsBatchingPeriod={16}
      windowSize={5}
      removeClippedSubviews={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={handleRefresh}
          tintColor={isDark ? T.textSub : '#131722'}
          colors={[T.accent]}
        />
      }
    />
  );
});

const mailboxStylesCache = new WeakMap<
  ThemeColors,
  Map<string, ReturnType<typeof makeMailboxStyles>>
>();

function getCachedMailboxStyles(
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeBottom: number,
  safeLeft: number,
  safeRight: number,
) {
  let byVariant = mailboxStylesCache.get(T);
  if (!byVariant) {
    byVariant = new Map();
    mailboxStylesCache.set(T, byVariant);
  }
  const normalizedTop = Math.max(safeTop, 0);
  const normalizedBottom = Math.max(safeBottom, 16);
  const normalizedLeft = Math.max(safeLeft, 0);
  const normalizedRight = Math.max(safeRight, 0);
  const key = `${isDark ? 1 : 0}:${normalizedTop}:${normalizedBottom}:${normalizedLeft}:${normalizedRight}`;
  const cached = byVariant.get(key);
  if (cached) return cached;
  if (byVariant.size >= 8) {
    const oldestKey = byVariant.keys().next().value;
    if (oldestKey !== undefined) {
      byVariant.delete(oldestKey);
    }
  }
  const created = makeMailboxStyles(T, isDark, normalizedTop, normalizedBottom, normalizedLeft, normalizedRight);
  byVariant.set(key, created);
  return created;
}

function makeMailboxStyles(
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeBottom: number,
  safeLeft: number,
  safeRight: number,
) {
  const cardBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const borderColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
  const accent = T.accent ?? (isDark ? '#347DFF' : '#2563EB');

  return StyleSheet.create({
    flex: { flex: 1 },
    screen: {
      flex: 1,
      backgroundColor: isDark ? '#121212' : GLight.bg,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingLeft: 16 + safeLeft,
      paddingRight: 16 + safeRight,
      paddingTop: Math.max(safeTop, 0) + 8,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: borderColor,
    },
    headerIconBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
    },
    headerRightSpacer: {
      width: 38,
      height: 38,
    },
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 12,
    },
    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    stateContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingLeft: 32 + safeLeft,
      paddingRight: 32 + safeRight,
      paddingBottom: Math.max(safeBottom, 16),
      gap: 10,
    },
    stateTitle: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textAlign: 'center',
      marginTop: 6,
    },
    stateSub: {
      color: T.textMuted,
      fontSize: FONT_SIZE.md,
      textAlign: 'center',
      lineHeight: 20,
    },
    retryBtn: {
      marginTop: 10,
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: accent,
    },
    retryBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    listContent: {
      paddingTop: 16,
      paddingLeft: 16 + safeLeft,
      paddingRight: 16 + safeRight,
      paddingBottom: Math.max(safeBottom, 16) + 16,
    },
    listFeedbackWrap: {
      paddingTop: 12,
      paddingLeft: 16 + safeLeft,
      paddingRight: 16 + safeRight,
    },
    listCard: {
      backgroundColor: cardBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor,
      overflow: 'hidden',
    },
    rowCardItem: {
      backgroundColor: cardBg,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor,
    },
    rowCardItemFirst: {
      borderTopWidth: 1,
      borderTopLeftRadius: 14,
      borderTopRightRadius: 14,
      overflow: 'hidden',
    },
    rowCardItemLast: {
      borderBottomWidth: 1,
      borderBottomLeftRadius: 14,
      borderBottomRightRadius: 14,
      overflow: 'hidden',
    },
    mailRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 13,
      paddingHorizontal: 14,
      gap: 10,
    },
    mailRowPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
    },
    unreadSlot: {
      width: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    unreadDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: accent,
    },
    mailRowMain: {
      flex: 1,
      gap: 3,
    },
    mailRowHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    mailFrom: {
      flex: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },
    mailUnreadText: {
      color: T.text,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    mailTime: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
    },
    mailSubject: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },
    mailPreview: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 18,
    },
    rowDeleteBtn: {
      padding: 6,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: borderColor,
    },
    readerContent: {
      paddingTop: 16,
      paddingLeft: 16 + safeLeft,
      paddingRight: 16 + safeRight,
      paddingBottom: Math.max(safeBottom, 16) + 20,
      gap: 14,
    },
    card: {
      backgroundColor: cardBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor,
      padding: 16,
      gap: 10,
    },
    readerSubject: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    readerMetaRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 8,
    },
    readerMetaText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
    },
    readerBody: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      lineHeight: 22,
    },
    readerActionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    actionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor,
    },
    actionPrimary: {
      backgroundColor: accent,
      borderColor: accent,
    },
    actionDanger: {
      borderColor: 'rgba(239,68,68,0.3)',
    },
    actionPrimaryText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    actionSecondaryText: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },
    actionDangerText: {
      color: '#EF4444',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },
    feedbackBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      padding: 12,
      borderRadius: 10,
      borderWidth: 1,
    },
    feedbackDismissBtn: {
      padding: 2,
    },
    feedbackError: {
      backgroundColor: 'rgba(239,68,68,0.08)',
      borderColor: 'rgba(239,68,68,0.28)',
    },
    feedbackSuccess: {
      backgroundColor: 'rgba(22,163,74,0.08)',
      borderColor: 'rgba(22,163,74,0.28)',
    },
    feedbackText: {
      flex: 1,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },
    feedbackErrorText: {
      color: '#EF4444',
    },
    feedbackSuccessText: {
      color: '#16A34A',
    },
    replyHeading: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    input: {
      color: T.text,
      backgroundColor: isDark ? '#121212' : '#F8FAFC',
      borderWidth: 1,
      borderColor,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: FONT_SIZE.md,
    },
    replyBodyInput: {
      minHeight: 110,
    },
    sendBtn: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      borderRadius: 10,
      backgroundColor: accent,
    },
    sendBtnDisabled: {
      opacity: 0.6,
    },
  });
}
