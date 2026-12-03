// ============================================================================
// FILE: src/features/news/NewsScreen.tsx
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Implements the standalone Broker Market News screen (`/news`) backed by
//   `fetchBrokerNews` (`GET /api/v1/news`), with pull-to-refresh, search,
//   category and currency filters, sanitized external link opening, and clean
//   loading / empty / unavailable / error states with zero mock data.
// ============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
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
  BrokerNewsError,
  fetchBrokerNews,
  NEWS_MAX_ITEMS,
  sanitizeBrokerNewsUrl,
  type BrokerNewsErrorKind,
  type BrokerNewsItem,
} from '../../api/news';
import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { hideSidebarDestination } from '../../ui/components/sidebarDestinationHostController';
import { GLight, type ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import { useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';

type NewsViewState =
  | { kind: 'loading' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; items: BrokerNewsItem[] };

const formatNewsAge = (publishedAt: number): string => {
  if (!Number.isFinite(publishedAt) || publishedAt <= 0) return '';
  const publishedMs = publishedAt < 1_000_000_000_000 ? publishedAt * 1000 : publishedAt;
  const diffSec = Math.max(0, Math.floor((Date.now() - publishedMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
};

const formatCategoryLabel = (category: string): string => {
  if (!category) return '';
  return category.charAt(0).toUpperCase() + category.slice(1);
};

export function NewsScreen() {
  const isScreenFocused = useIsFocused();
  return <NewsScreenInner isScreenFocused={isScreenFocused} />;
}

export const NewsScreenInner = memo(function NewsScreenInner({
  isScreenFocused,
}: {
  isScreenFocused: boolean;
}) {
  const T = useTheme({ active: isScreenFocused });
  const isDark = useIsDarkTheme({ active: isScreenFocused });
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const [viewState, setViewState] = useState<NewsViewState>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedCurrency, setSelectedCurrency] = useState<string>('ALL');

  const abortControllerRef = useRef<AbortController | null>(null);

  const styles = useMemo(
    () => makeNewsStyles(T, isDark, insets.top, insets.bottom),
    [T, isDark, insets.top, insets.bottom],
  );

  const loadNews = useCallback(async (showSpinner = true) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (showSpinner) {
      setViewState((current) => (current.kind === 'ready' ? current : { kind: 'loading' }));
    }

    try {
      const items = await fetchBrokerNews({
        limit: NEWS_MAX_ITEMS,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const sorted = items.slice().sort((a, b) => b.publishedAt - a.publishedAt);
      setViewState({ kind: 'ready', items: sorted });
    } catch (error) {
      if (controller.signal.aborted) return;

      const errorKind: BrokerNewsErrorKind =
        error instanceof BrokerNewsError ? error.kind : 'failed';
      if (errorKind === 'unavailable') {
        setViewState({
          kind: 'unavailable',
          message: t('News service unavailable'),
        });
      } else {
        setViewState({
          kind: 'error',
          message: error instanceof Error && error.message
            ? error.message
            : t('Could not load news'),
        });
      }
    }
  }, [t]);

  useEffect(() => {
    if (!isScreenFocused) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      return undefined;
    }

    void loadNews(true);

    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [isScreenFocused, loadNews]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void loadNews(false).finally(() => setRefreshing(false));
  }, [loadNews]);

  const handleBack = useCallback(() => {
    if (hideSidebarDestination()) {
      return;
    }
    safeRouterBack(router, '/(tabs)/settings');
  }, []);

  const handleOpenArticle = useCallback((item: BrokerNewsItem) => {
    const safeUrl = sanitizeBrokerNewsUrl(item.url);
    if (!safeUrl) return;
    void Linking.openURL(safeUrl).catch(() => undefined);
  }, []);

  const allItems = viewState.kind === 'ready' ? viewState.items : [];

  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      if (item.category) set.add(item.category);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [allItems]);

  const availableCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      if (item.currency) set.add(item.currency);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [allItems]);

  useEffect(() => {
    if (selectedCategory !== 'ALL' && !availableCategories.includes(selectedCategory)) {
      setSelectedCategory('ALL');
    }
  }, [availableCategories, selectedCategory]);

  useEffect(() => {
    if (selectedCurrency !== 'ALL' && !availableCurrencies.includes(selectedCurrency)) {
      setSelectedCurrency('ALL');
    }
  }, [availableCurrencies, selectedCurrency]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allItems.filter((item) => {
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) {
        return false;
      }
      if (selectedCurrency !== 'ALL' && item.currency !== selectedCurrency) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q) ||
        item.currency.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [allItems, searchQuery, selectedCategory, selectedCurrency]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    selectedCategory !== 'ALL' ||
    selectedCurrency !== 'ALL';

  const handleClearFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedCategory('ALL');
    setSelectedCurrency('ALL');
  }, []);

  const keyExtractor = useCallback((item: BrokerNewsItem) => String(item.id), []);

  const renderItem = useCallback(
    ({ item, index }: { item: BrokerNewsItem; index: number }) => (
      <NewsListRow
        item={item}
        isFirst={index === 0}
        isLast={index === filteredItems.length - 1}
        onPress={handleOpenArticle}
        styles={styles}
        mutedColor={T.textMuted}
      />
    ),
    [T.textMuted, filteredItems.length, handleOpenArticle, styles],
  );

  const accentColor = T.accent ?? (isDark ? '#347DFF' : '#2563EB');

  return (
    <Screen style={styles.screen}>
      <View style={styles.header}>
        <FastPressable
          onPress={handleBack}
          activateOnPressIn
          unstable_pressDelay={0}
          latencyLabel="news.back"
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          style={styles.headerIconBtn}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </FastPressable>

        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('News')}
          </Text>
        </View>

        <FastPressable
          onPress={() => void loadNews(true)}
          latencyLabel="news.refresh"
          hitSlop={12}
          style={styles.headerIconBtn}
          accessibilityRole="button"
          accessibilityLabel={t('Refresh')}
        >
          <Ionicons name="refresh" size={20} color={T.text} />
        </FastPressable>
      </View>

      {viewState.kind === 'loading' ? (
        <View style={styles.stateContainer}>
          <ActivityIndicator size="large" color={accentColor} />
          <Text style={styles.stateSub}>{t('Loading news…')}</Text>
        </View>
      ) : viewState.kind === 'unavailable' ? (
        <View style={styles.stateContainer}>
          <Ionicons name="newspaper-outline" size={44} color={T.textMuted} />
          <Text style={styles.stateTitle}>{t('News service unavailable')}</Text>
          <Text style={styles.stateSub}>{viewState.message}</Text>
          <FastPressable
            onPress={() => void loadNews(true)}
            style={styles.retryBtn}
            latencyLabel="news.unavailable.retry"
            accessibilityRole="button"
          >
            <Text style={styles.retryBtnText}>{t('Retry')}</Text>
          </FastPressable>
        </View>
      ) : viewState.kind === 'error' ? (
        <View style={styles.stateContainer}>
          <Ionicons name="alert-circle-outline" size={44} color="#EF4444" />
          <Text style={styles.stateTitle}>{t('Could not load news')}</Text>
          <Text style={styles.stateSub}>{viewState.message}</Text>
          <FastPressable
            onPress={() => void loadNews(true)}
            style={styles.retryBtn}
            latencyLabel="news.error.retry"
            accessibilityRole="button"
          >
            <Text style={styles.retryBtnText}>{t('Retry')}</Text>
          </FastPressable>
        </View>
      ) : allItems.length === 0 ? (
        <View style={styles.stateContainer}>
          <Ionicons name="newspaper-outline" size={44} color={T.textMuted} />
          <Text style={styles.stateTitle}>{t('No market news available')}</Text>
          <Text style={styles.stateSub}>
            {t('Market news articles from your broker feed will appear here.')}
          </Text>
          <FastPressable
            onPress={() => void loadNews(true)}
            style={styles.retryBtn}
            latencyLabel="news.empty.refresh"
            accessibilityRole="button"
          >
            <Text style={styles.retryBtnText}>{t('Refresh')}</Text>
          </FastPressable>
        </View>
      ) : (
        <View style={styles.flex}>
          <View style={styles.filtersContainer}>
            <View style={styles.searchBar}>
              <Ionicons name="search" size={18} color={T.textMuted} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={t('Search market news')}
                placeholderTextColor={T.textMuted}
                style={styles.searchInput}
                autoCapitalize="none"
                returnKeyType="search"
              />
              {searchQuery.length > 0 ? (
                <FastPressable
                  onPress={() => setSearchQuery('')}
                  latencyLabel="news.search.clear"
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t('Clear')}
                >
                  <Ionicons name="close-circle" size={18} color={T.textMuted} />
                </FastPressable>
              ) : null}
            </View>

            {availableCategories.length > 1 ? (
              <ScrollView
                horizontal
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
              >
                {availableCategories.map((category) => {
                  const active = selectedCategory === category;
                  return (
                    <FastPressable
                      key={`cat-${category}`}
                      onPress={() => setSelectedCategory(category)}
                      latencyLabel={`news.filter.category.${category}`}
                      style={[
                        styles.filterChip,
                        active && [styles.filterChipActive, { backgroundColor: accentColor, borderColor: accentColor }],
                      ]}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                        {category === 'ALL' ? t('All Categories') : formatCategoryLabel(category)}
                      </Text>
                    </FastPressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {availableCurrencies.length > 1 ? (
              <ScrollView
                horizontal
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
              >
                {availableCurrencies.map((currency) => {
                  const active = selectedCurrency === currency;
                  return (
                    <FastPressable
                      key={`cur-${currency}`}
                      onPress={() => setSelectedCurrency(currency)}
                      latencyLabel={`news.filter.currency.${currency}`}
                      style={[
                        styles.filterChip,
                        active && [styles.filterChipActive, { backgroundColor: accentColor, borderColor: accentColor }],
                      ]}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                        {currency === 'ALL' ? t('All Currencies') : currency}
                      </Text>
                    </FastPressable>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>

          {filteredItems.length === 0 ? (
            <View style={styles.stateContainer}>
              <Ionicons name="filter-outline" size={40} color={T.textMuted} />
              <Text style={styles.stateTitle}>{t('No matching news')}</Text>
              <Text style={styles.stateSub}>
                {t('Try adjusting your search or filter selection.')}
              </Text>
              {hasActiveFilters ? (
                <FastPressable
                  onPress={handleClearFilters}
                  style={styles.retryBtn}
                  latencyLabel="news.filters.clear"
                  accessibilityRole="button"
                >
                  <Text style={styles.retryBtnText}>{t('Clear Filters')}</Text>
                </FastPressable>
              ) : null}
            </View>
          ) : (
            <FlatList
              data={filteredItems}
              keyExtractor={keyExtractor}
              renderItem={renderItem}
              style={styles.flex}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              showsVerticalScrollIndicator={false}
              initialNumToRender={12}
              maxToRenderPerBatch={10}
              updateCellsBatchingPeriod={16}
              windowSize={7}
              removeClippedSubviews={Platform.OS === 'android'}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={handleRefresh}
                  tintColor={isDark ? T.textSub : '#131722'}
                  colors={[accentColor]}
                />
              }
            />
          )}
        </View>
      )}
    </Screen>
  );
});

const NewsListRow = memo(function NewsListRow({
  item,
  isFirst,
  isLast,
  onPress,
  styles,
  mutedColor,
}: {
  item: BrokerNewsItem;
  isFirst: boolean;
  isLast: boolean;
  onPress: (item: BrokerNewsItem) => void;
  styles: ReturnType<typeof makeNewsStyles>;
  mutedColor: string;
}) {
  const ageText = formatNewsAge(item.publishedAt);

  return (
    <View
      style={[
        styles.rowCardItem,
        isFirst && styles.rowCardItemFirst,
        isLast && styles.rowCardItemLast,
      ]}
    >
      <FastPressable
        onPress={() => onPress(item)}
        style={({ pressed }) => [styles.newsRow, pressed && styles.newsRowPressed]}
        latencyLabel="news.article.open"
        accessibilityRole="button"
      >
        <View style={styles.newsRowMain}>
          <Text style={styles.newsTitle} numberOfLines={2}>
            {item.title}
          </Text>
          {item.body ? (
            <Text style={styles.newsBody} numberOfLines={2}>
              {item.body}
            </Text>
          ) : null}
          <View style={styles.newsMetaRow}>
            {item.currency ? (
              <View style={styles.currencyPill}>
                <Text style={styles.currencyPillText}>{item.currency}</Text>
              </View>
            ) : null}
            {item.category ? (
              <Text style={styles.newsMetaText}>{formatCategoryLabel(item.category)}</Text>
            ) : null}
            {item.source ? <Text style={styles.newsMetaText}>{item.source}</Text> : null}
            <View style={styles.metaSpacer} />
            {ageText ? <Text style={styles.newsMetaText}>{ageText}</Text> : null}
          </View>
        </View>
        <Ionicons name="open-outline" size={16} color={mutedColor} style={styles.openIcon} />
      </FastPressable>
      {!isLast ? <View style={styles.divider} /> : null}
    </View>
  );
});

function makeNewsStyles(
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeBottom: number,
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
      paddingHorizontal: 16,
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
    filtersContainer: {
      paddingTop: 12,
      paddingBottom: 6,
      gap: 8,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 16,
      paddingHorizontal: 12,
      height: 40,
      borderRadius: 12,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor,
      gap: 8,
    },
    searchInput: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.md,
      paddingVertical: 0,
    },
    filterRow: {
      paddingHorizontal: 16,
      gap: 8,
      alignItems: 'center',
    },
    filterChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor,
    },
    filterChipActive: {
      borderWidth: 1,
    },
    filterChipText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },
    filterChipTextActive: {
      color: '#FFFFFF',
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    stateContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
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
      padding: 16,
      paddingTop: 8,
      paddingBottom: Math.max(safeBottom, 16) + 16,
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
    newsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 14,
      gap: 10,
    },
    newsRowPressed: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
    },
    newsRowMain: {
      flex: 1,
      gap: 6,
    },
    newsTitle: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      lineHeight: 20,
    },
    newsBody: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 18,
    },
    newsMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
    },
    currencyPill: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(52,125,255,0.16)' : 'rgba(37,99,235,0.1)',
    },
    currencyPillText: {
      color: accent,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    newsMetaText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
    },
    metaSpacer: {
      flex: 1,
    },
    openIcon: {
      marginLeft: 4,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: borderColor,
    },
  });
}
