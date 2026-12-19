import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchActiveSubscriptions,
  type TraderSubscription,
} from '../../api/subscriptions';
import { useTranslation } from '../../i18n/useTranslation';
import { subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import { useUserPreferences } from '../../state/userPreferences';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { hideSidebarDestination } from '../../ui/components/sidebarDestinationHostController';
import { GLight, type ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import { useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';

const SUBSCRIPTIONS_SESSION_CACHE_TTL_MS = 60_000;
type SubscriptionsCacheEntry = {
  subscriptions: TraderSubscription[];
  fetchedAt: number;
};
const subscriptionsSessionCache = new Map<string, SubscriptionsCacheEntry>();

try {
  subscribeActiveBrokerSession((event) => {
    if (event.type === 'activated' || event.type === 'transition') {
      subscriptionsSessionCache.clear();
    }
  });
} catch {
  // Ignore in stripped unit-test runtimes.
}

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'CanceledError');

export type SubscriptionsScreenProps = Readonly<{
  hosted?: boolean;
  onHostedBack?: () => void;
}>;

const formatSubscriptionDate = (value: string | null): string => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString();
};

export const SubscriptionsScreen = memo(function SubscriptionsScreen({
  hosted = false,
  onHostedBack,
}: SubscriptionsScreenProps = {}) {
  const isDark = useIsDarkTheme();
  const isFocused = useIsFocused();
  const T = useTheme({ active: isFocused });
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const brokerId = useUserPreferences((s) => s.brokerId);
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const loginString = resolveTradingLoginString();

  const [subscriptions, setSubscriptions] = useState<TraderSubscription[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const requestAbortRef = useRef<AbortController | null>(null);

  const styles = useMemo(
    () => makeSubscriptionsStyles(T, isDark, insets.top, insets.bottom, insets.left, insets.right),
    [T, isDark, insets.bottom, insets.left, insets.right, insets.top],
  );

  const handleBack = useCallback(() => {
    if (hosted) {
      if (onHostedBack) {
        onHostedBack();
      } else {
        hideSidebarDestination();
      }
      return;
    }
    safeRouterBack(router, '/(tabs)/settings');
  }, [hosted, onHostedBack]);

  const loadSubscriptions = useCallback(async (isRefresh = false) => {
    requestAbortRef.current?.abort();
    requestAbortRef.current = null;

    if (!isLoggedIn || !loginString) {
      subscriptionsSessionCache.clear();
      setSubscriptions([]);
      setErrorMessage(null);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const cacheKey = `${brokerId || ''}:${loginString}`;
    if (!isRefresh) {
      const cached = subscriptionsSessionCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < SUBSCRIPTIONS_SESSION_CACHE_TTL_MS) {
        setSubscriptions(cached.subscriptions);
        setErrorMessage(null);
        setLoading(false);
        setRefreshing(false);
        return;
      }
    }

    const controller = new AbortController();
    requestAbortRef.current = controller;

    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setErrorMessage(null);
    try {
      const response = await fetchActiveSubscriptions(
        {
          login: loginString,
          brokerId: brokerId || undefined,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      subscriptionsSessionCache.set(cacheKey, {
        subscriptions: response.subscriptions,
        fetchedAt: Date.now(),
      });
      setSubscriptions(response.subscriptions);
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      setErrorMessage(
        error instanceof Error ? error.message : t('Unable to load active subscriptions.'),
      );
    } finally {
      if (requestAbortRef.current === controller) {
        requestAbortRef.current = null;
        setLoading(false);
        setRefreshing(false);
      } else if (requestAbortRef.current === null) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [brokerId, isLoggedIn, loginString, t]);

  useEffect(() => {
    if (!isFocused) {
      requestAbortRef.current?.abort();
      requestAbortRef.current = null;
      setLoading(false);
      setRefreshing(false);
      return undefined;
    }
    void loadSubscriptions(false);
    return () => {
      requestAbortRef.current?.abort();
      requestAbortRef.current = null;
    };
  }, [isFocused, loadSubscriptions]);

  const accentColor = isDark ? '#347DFF' : '#3B82F6';

  return (
    <Screen style={styles.screen}>
      <View style={styles.header}>
        <FastPressable
          onPress={handleBack}
          activateOnPressIn
          unstable_pressDelay={0}
          latencyLabel="subscriptions.back"
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </FastPressable>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t('Subscriptions')}</Text>
        </View>
        <View style={styles.headerRightSpacer} />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { void loadSubscriptions(true); }}
            tintColor={accentColor}
          />
        }
      >
        {loading && subscriptions.length === 0 ? (
          <View style={styles.centerCard}>
            <ActivityIndicator color={accentColor} />
            <Text style={styles.mutedText}>{t('Loading active subscriptions...')}</Text>
          </View>
        ) : null}

        {errorMessage ? (
          <View style={[styles.card, styles.errorCard]} accessibilityRole="alert">
            <Text style={styles.errorText}>{errorMessage}</Text>
            <FastPressable
              onPress={() => { void loadSubscriptions(true); }}
              latencyLabel="subscriptions.retry"
              style={[styles.retryBtn, { backgroundColor: accentColor }]}
            >
              <Text style={styles.retryBtnText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}>{t('Retry')}</Text>
            </FastPressable>
          </View>
        ) : null}

        {!loading && !errorMessage && subscriptions.length === 0 ? (
          <View style={styles.centerCard}>
            <Ionicons name="card-outline" size={32} color={T.textMuted} />
            <Text style={styles.emptyTitle}>{t('No active subscriptions')}</Text>
            <Text style={styles.mutedText}>
              {isLoggedIn
                ? t('Active account plans and market-data subscriptions will appear here.')
                : t('Sign in to a trading account to view active subscriptions.')}
            </Text>
          </View>
        ) : null}

        {subscriptions.map((sub, index) => {
          const normalizedStatus = sub.status.toLowerCase();
          const isPositiveStatus =
            normalizedStatus === 'active' ||
            normalizedStatus === 'trial' ||
            normalizedStatus === 'trialing';
          const isCancelledOrExpired =
            normalizedStatus === 'cancelled' ||
            normalizedStatus === 'expired';
          const statusColor = isPositiveStatus
            ? '#22C55E'
            : isCancelledOrExpired
              ? '#EF4444'
              : '#F59E0B';
          const statusLabel = sub.status.replace(/_/g, ' ').toUpperCase();
          const renewalText = sub.cancelAtPeriodEnd
            ? t('Cancels at period end')
            : sub.autoProlong
              ? t('Auto-renew enabled')
              : t('Manual renewal');

          return (
            <View key={sub.subscriptionId || `${sub.productId}-${index}`} style={styles.card}>
              <View style={styles.rowHeader}>
                <View style={styles.titleBlock}>
                  <Text style={styles.planTitle}>{sub.productId}</Text>
                  <Text style={styles.planTier}>{sub.tierId}</Text>
                </View>
                <View style={[styles.statusBadge, { borderColor: statusColor }]}>
                  <Text style={[styles.statusBadgeText, { color: statusColor }]}>
                    {statusLabel}
                  </Text>
                </View>
              </View>
              <View style={styles.divider} />
              <View style={styles.metaList}>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>{t('Billing')}</Text>
                  <Text style={styles.metaValue}>
                    {sub.lastChargedAmount > 0
                      ? `${sub.lastChargedAmount.toFixed(2)} ${sub.currency}`
                      : t('Included')}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>{t('Current Period Ends')}</Text>
                  <Text style={styles.metaValue}>{formatSubscriptionDate(sub.currentPeriodEnd)}</Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>{t('Renewal')}</Text>
                  <Text style={styles.metaValue}>{renewalText}</Text>
                </View>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
});

function makeSubscriptionsStyles(
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeBottom: number,
  safeLeft = 0,
  safeRight = 0,
) {
  const cardBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const borderColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';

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
    backBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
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
    headerRightSpacer: {
      width: 38,
      height: 38,
    },
    content: {
      paddingTop: 16,
      paddingLeft: 16 + safeLeft,
      paddingRight: 16 + safeRight,
      paddingBottom: Math.max(safeBottom, 16) + 20,
      gap: 12,
    },
    card: {
      backgroundColor: cardBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor,
      overflow: 'hidden',
    },
    centerCard: {
      backgroundColor: cardBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor,
      padding: 24,
      alignItems: 'center',
      gap: 8,
    },
    errorCard: {
      padding: 16,
      gap: 10,
      borderColor: 'rgba(239,68,68,0.35)',
    },
    errorText: {
      color: '#EF4444',
      fontSize: FONT_SIZE.sm,
      lineHeight: 19,
    },
    retryBtn: {
      alignSelf: 'flex-start',
      minHeight: 40,
      justifyContent: 'center',
      borderRadius: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    retryBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    emptyTitle: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    mutedText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      textAlign: 'center',
      lineHeight: 19,
    },
    rowHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: 14,
      gap: 10,
    },
    titleBlock: { flex: 1, gap: 2 },
    planTitle: { color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold },
    planTier: { color: T.textMuted, fontSize: FONT_SIZE.sm },
    statusBadge: {
      borderWidth: 1,
      borderRadius: 6,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    statusBadgeText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.uiSemibold },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: borderColor,
    },
    metaList: {
      padding: 14,
      gap: 8,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    metaLabel: { color: T.textMuted, fontSize: FONT_SIZE.sm },
    metaValue: {
      color: T.text,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },
  });
}
