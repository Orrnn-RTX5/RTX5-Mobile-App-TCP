/**
 * Responsive RTX5 Market News screen.
 *
 * Designed with Google News Material 3 editorial craft on phones and high-density
 * master-detail layout on tablets:
 * - Phone (< 768px): clean borderless editorial masthead with edition date & live wire subtitle,
 *   Material 3 underline view tabs (`All` / `Unread` / `Important`), tonal topic chips,
 *   signature `"Top stories"` section header, Hero Lead Story card (#1) + Google News
 *   asymmetric 2-column rows (publisher + headline left, 82x82 editorial artwork tile right),
 *   distraction-free plain-text reader sheet, and minimal bottom status footer.
 * - Tablet / landscape (>= 768px): single-row toolbar, sticky tabular grid
 *   (`Subject | Source | Category | Time`), docked 44% right-side plain-text
 *   article reader, and summary footer.
 *
 * SECURITY INVARIANT:
 * - Never renders an embedded browser, HTML engine, or clickable external URL.
 * - Never opens external links from RSS feeds.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import React, { memo, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  BackHandler,
  Easing,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';
import { useTranslation } from '../../i18n/useTranslation';
import { useActiveOrDeferredThemeMode } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import { AppMenuIcon } from '../../ui/components/AppMenuIcon';
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { SidebarHostedDestinationContext } from '../../ui/components/sidebarHostedDestinationContext';
import {
  hideSidebarDestination,
  sidebarDestinationController,
} from '../../ui/components/sidebarDestinationHostController';
import {
  openSidebarDrawerImmediately,
  scheduleAfterSidebarOpenVisual,
} from '../../ui/components/sidebarDrawerController';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TABULAR_NUMS,
  TEXT_METRICS,
  TYPE,
} from '../../ui/theme/typography';
import { safeRouterBack } from '../../utils/navigation';
import { NewsArticleReader } from './components/NewsArticleReader';
import { NewsListItem } from './components/NewsListItem';
import { NewsSummaryBar } from './components/NewsSummaryBar';
import { NewsToolbar } from './components/NewsToolbar';
import { getNewsPalette } from './newsTheme';
import type { NewsItem } from './types';
import {
  formatNewsEditionDate,
  NEWS_DISABLED_MESSAGE,
  useNewsFeed,
} from './useNewsFeed';
import { useNewsMarketCharts } from './useNewsMarketCharts';

const NEWS_BODY_PREWARM_DELAY_MS = 0;
const TABLET_BREAKPOINT_PX = 768;
const NARROW_PHONE_BREAKPOINT_PX = 380;
const SKELETON_ROW_KEYS = ['sk-row-1', 'sk-row-2', 'sk-row-3'] as const;

export interface NewsScreenInnerProps {
  isScreenFocused: boolean;
}

export const NewsScreenInner = memo(function NewsScreenInner({
  isScreenFocused,
}: NewsScreenInnerProps) {
  const hostedInSidebar = useContext(SidebarHostedDestinationContext);
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused,
    NEWS_BODY_PREWARM_DELAY_MS,
  );
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const themeMode = useActiveOrDeferredThemeMode(isScreenFocused, 640);
  const effectiveIsDark = themeMode === 'dark';
  const palette = useMemo(() => getNewsPalette(effectiveIsDark), [effectiveIsDark]);

  const hideActionSheet = useUIState((state) => state.hideActionSheet);

  const isTablet = width >= TABLET_BREAKPOINT_PX;
  const isNarrowPhone = width < NARROW_PHONE_BREAKPOINT_PX;

  const feed = useNewsFeed({ active: isScreenFocused });
  const marketCharts = useNewsMarketCharts({
    active: isScreenFocused,
    enabled: feed.enabled,
    items: feed.items,
    selectedSymbol: feed.selectedSymbol,
  });

  const {
    refresh: refreshFeed,
    setScope: setFeedScope,
    setCategory: setFeedCategory,
    selectViewTab: selectFeedViewTab,
    openItem: openFeedItem,
    closeReader: closeFeedReader,
  } = feed;

  const selectedIdRef = useRef<number | null>(feed.selectedId);
  selectedIdRef.current = feed.selectedId;

  const readIdsRef = useRef(feed.readIds);
  readIdsRef.current = feed.readIds;

  const seriesByItemIdRef = useRef(marketCharts.seriesByItemId);
  seriesByItemIdRef.current = marketCharts.seriesByItemId;

  const viewFilterRef = useRef(feed.viewFilter);
  viewFilterRef.current = feed.viewFilter;

  const closeReaderRef = useRef(closeFeedReader);
  closeReaderRef.current = closeFeedReader;

  // Smooth masthead refresh icon rotation (paused whenever screen blurs or AppState !== 'active'
  // so native CADisplayLink / Choreographer loops never tick while inactive or backgrounded)
  const headerSpinAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!feed.loading || !isScreenFocused) {
      headerSpinAnim.stopAnimation();
      headerSpinAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(headerSpinAnim, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    const syncVisibility = (state: string) => {
      loop.stop();
      headerSpinAnim.setValue(0);
      if (state === 'active') {
        loop.reset();
        loop.start();
      }
    };
    syncVisibility(AppState.currentState);
    const appStateSub = AppState.addEventListener('change', syncVisibility);
    return () => {
      appStateSub.remove();
      loop.stop();
      headerSpinAnim.setValue(0);
    };
  }, [feed.loading, isScreenFocused, headerSpinAnim]);

  const headerSpinRotate = useMemo(
    () =>
      headerSpinAnim.interpolate({
        inputRange: [0, 1],
        outputRange: ['0deg', '360deg'],
      }),
    [headerSpinAnim],
  );

  // Allow hardware Back / swipe Back to dismiss an open article reader before exiting News.
  useEffect(() => {
    if (!isScreenFocused) return undefined;
    const unregisterHost = sidebarDestinationController.registerBackHandler('news', () => {
      if (selectedIdRef.current !== null) {
        closeReaderRef.current();
        return true;
      }
      return false;
    });
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectedIdRef.current !== null) {
        closeReaderRef.current();
        return true;
      }
      return false;
    });
    return () => {
      unregisterHost();
      backSub.remove();
    };
  }, [isScreenFocused]);

  const routeParams = useLocalSearchParams<{ source?: string }>();
  const hostSnapshot = sidebarDestinationController.getSnapshot();
  const openedFromSidebar =
    hostedInSidebar
    || routeParams.source === 'sidebar'
    || (hostSnapshot.activeDestination === 'news' && hostSnapshot.source === 'sidebar');

  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  const handleBack = useCallback(() => {
    if (selectedIdRef.current !== null) {
      closeReaderRef.current();
      return;
    }
    if (hideSidebarDestination()) {
      return;
    }
    safeRouterBack(router, '/(tabs)/settings');
  }, []);

  const handlePullRefresh = useCallback(() => {
    void refreshFeed(true);
  }, [refreshFeed]);

  const handleToolbarRefresh = useCallback(() => {
    void refreshFeed(false);
  }, [refreshFeed]);

  const handleResetFilters = useCallback(() => {
    setFeedScope('all');
    setFeedCategory('all');
    if (viewFilterRef.current !== 'all') {
      selectFeedViewTab('all');
    }
  }, [selectFeedViewTab, setFeedCategory, setFeedScope]);

  const hasActiveFilters =
    feed.scope !== 'all' || feed.category !== 'all' || feed.viewFilter !== 'all';

  const keyExtractor = useCallback((item: NewsItem) => String(item.id), []);

  const readIdsVersionRef = useRef(0);
  const lastReadIdsRef = useRef(feed.readIds);
  if (lastReadIdsRef.current !== feed.readIds) {
    lastReadIdsRef.current = feed.readIds;
    readIdsVersionRef.current += 1;
  }

  const seriesVersionRef = useRef(0);
  const lastSeriesMapRef = useRef(marketCharts.seriesByItemId);
  if (lastSeriesMapRef.current !== marketCharts.seriesByItemId) {
    lastSeriesMapRef.current = marketCharts.seriesByItemId;
    seriesVersionRef.current += 1;
  }

  const listExtraData = useMemo(
    () =>
      `${feed.selectedId ?? 'none'}|${readIdsVersionRef.current}|${seriesVersionRef.current}|${isTablet ? 1 : 0}|${palette.isDark ? 1 : 0}`,
    [feed.readIds, feed.selectedId, isTablet, marketCharts.seriesByItemId, palette.isDark],
  );

  const renderNewsRow = useCallback(
    ({ item, index }: ListRenderItemInfo<NewsItem>) => (
      <NewsListItem
        item={item}
        index={index}
        isTablet={isTablet}
        isUnread={!readIdsRef.current.has(String(item.id))}
        isSelected={selectedIdRef.current === item.id}
        palette={palette}
        chartSeries={seriesByItemIdRef.current.get(item.id) ?? null}
        onPress={openFeedItem}
      />
    ),
    [isTablet, openFeedItem, palette],
  );

  const editionDate = useMemo(() => formatNewsEditionDate(), []);

  const mastheadSubtitle = !feed.enabled
    ? 'Paused in Options'
    : feed.errorKind
      ? 'Reconnecting to wire'
      : feed.loading && !feed.loaded
        ? `${editionDate} · Syncing`
        : editionDate
          ? `${editionDate} · Live wire`
          : 'Live market wire';

  // Section header above the lead story (reflects active view/scope/category without redundant "All · All")
  const sectionHeading = useMemo(() => {
    if (feed.viewFilter === 'unread') return 'Unread briefing';
    if (feed.viewFilter === 'important') return 'Key market alerts';
    if (feed.scope === 'symbol' && feed.selectedSymbol && feed.category !== 'all') {
      return `${feed.selectedSymbol} · ${feed.activeCategoryLabel}`;
    }
    if (feed.category !== 'all') return `${feed.activeCategoryLabel} headlines`;
    if (feed.scope === 'symbol' && feed.selectedSymbol) {
      return `${feed.selectedSymbol} coverage`;
    }
    return 'Top stories';
  }, [
    feed.activeCategoryLabel,
    feed.category,
    feed.scope,
    feed.selectedSymbol,
    feed.viewFilter,
  ]);

  const renderPhoneSectionHeader = useCallback(() => {
    if (isTablet || feed.visibleItems.length === 0) return null;
    return (
      <View style={styles.sectionHeaderRow}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.sectionHeaderTitle, { color: palette.accentBrand }]}
        >
          {sectionHeading}
        </Text>
        <Text
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.sectionHeaderCount, { color: palette.textMuted }]}
        >
          {feed.visibleItems.length} {feed.visibleItems.length === 1 ? 'story' : 'stories'}
        </Text>
      </View>
    );
  }, [feed.visibleItems.length, isTablet, palette.accentBrand, palette.textMuted, sectionHeading]);

  // Clean Google News Editorial Masthead (no boxy button borders or loud neon badges)
  const renderHeader = () => (
    <View
      style={[
        styles.header,
        {
          paddingTop: Math.max(insets.top, 0) + 6,
          paddingLeft: 12 + insets.left,
          paddingRight: 12 + insets.right,
          backgroundColor: palette.surfaceHeader,
        },
      ]}
    >
      {openedFromSidebar ? (
        <Pressable
          onPress={handleOpenMenu}
          activateOnTouchStart={Platform.OS !== 'ios'}
          hitSlop={12}
          style={styles.headerIconBtn}
          latencyLabel="news.menu"
          accessibilityRole="button"
          accessibilityLabel={t('Open menu')}
        >
          <AppMenuIcon color={palette.textHeadline} />
        </Pressable>
      ) : (
        <Pressable
          onPress={handleBack}
          activateOnPressIn
          unstable_pressDelay={0}
          hitSlop={12}
          style={styles.headerIconBtn}
          latencyLabel="news.back"
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={22} color={palette.textHeadline} />
        </Pressable>
      )}

      <View style={styles.headerTitleCol}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.headerTitle, { color: palette.textHeadline }]}
        >
          {t('Market News')}
        </Text>
        <View style={styles.headerMetaRow}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            style={[styles.headerSubtitle, { color: palette.textSecondary }]}
          >
            {mastheadSubtitle}
          </Text>
        </View>
      </View>

      {!isTablet && feed.enabled ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh"
          accessibilityState={{ disabled: feed.loading }}
          disabled={feed.loading}
          latencyLabel="news.header.refresh"
          hitSlop={10}
          onPress={handleToolbarRefresh}
          style={({ pressed }) => [
            styles.headerIconBtn,
            {
              backgroundColor: pressed ? palette.surfaceChipIdle : 'transparent',
              opacity: feed.loading ? 0.55 : 1,
            },
          ]}
        >
          <Animated.View style={{ transform: [{ rotate: headerSpinRotate }] }}>
            <Ionicons name="refresh" size={20} color={palette.textSecondary} />
          </Animated.View>
        </Pressable>
      ) : null}
    </View>
  );

  const renderTabletTableHeader = () => (
    <View
      style={[
        styles.tabletHeaderRow,
        {
          backgroundColor: palette.bgTableHeader,
          borderBottomColor: palette.borderDivider,
        },
      ]}
    >
      <View
        style={[
          styles.tabletSubjectHeaderCell,
          { borderRightColor: palette.borderDivider },
        ]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.tabletHeaderText, { color: palette.textMuted }]}
        >
          SUBJECT
        </Text>
      </View>
      <View
        style={[
          styles.tabletSourceHeaderCell,
          { borderRightColor: palette.borderDivider },
        ]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.tabletHeaderText, { color: palette.textMuted }]}
        >
          SOURCE
        </Text>
      </View>
      <View
        style={[
          styles.tabletCategoryHeaderCell,
          { borderRightColor: palette.borderDivider },
        ]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.tabletHeaderText, { color: palette.textMuted }]}
        >
          CATEGORY
        </Text>
      </View>
      <View style={styles.tabletTimeHeaderCell}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          style={[styles.tabletHeaderText, { color: palette.textMuted }]}
        >
          TIME
        </Text>
      </View>
    </View>
  );

  // Google News Skeleton Loader mirroring Hero Lead + Asymmetric Feed Rows
  const renderLoadingSkeleton = (message: string) => (
    <View
      style={[styles.skeletonWrap, { backgroundColor: palette.surfaceCanvas }]}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.syncingHeaderRow}>
        <ActivityIndicator size="small" color={palette.accentBrand} />
        <Text
          testID="news-state-message"
          style={[styles.syncingText, { color: palette.textSecondary }]}
        >
          {message}
        </Text>
      </View>

      {/* Hero Lead Skeleton */}
      <View accessible={false} style={styles.skeletonHeroBlock}>
        <View
          style={[
            styles.skeletonHeroCover,
            { backgroundColor: palette.skeletonBgStrong },
          ]}
        />
        <View style={[styles.skeletonPublisher, { backgroundColor: palette.skeletonBg }]} />
        <View style={[styles.skeletonTitleWide, { backgroundColor: palette.skeletonBgStrong }]} />
        <View style={[styles.skeletonTitleMid, { backgroundColor: palette.skeletonBg }]} />
      </View>

      <View style={[styles.skeletonDivider, { backgroundColor: palette.borderDivider }]} />

      {/* Asymmetric Google News Row Skeletons */}
      {SKELETON_ROW_KEYS.map((key) => (
        <View key={key} accessible={false}>
          <View style={styles.skeletonRowSplit}>
            <View style={styles.skeletonRowLeft}>
              <View style={[styles.skeletonPublisherSm, { backgroundColor: palette.skeletonBg }]} />
              <View style={[styles.skeletonLineWide, { backgroundColor: palette.skeletonBgStrong }]} />
              <View style={[styles.skeletonLineShort, { backgroundColor: palette.skeletonBg }]} />
            </View>
            <View style={[styles.skeletonThumb, { backgroundColor: palette.skeletonBgStrong }]} />
          </View>
          <View style={[styles.skeletonDivider, { backgroundColor: palette.borderDivider }]} />
        </View>
      ))}
    </View>
  );

  const renderStateView = (message: string) => {
    const isInitialLoading = !feed.loaded && feed.loading;
    if (isInitialLoading) {
      return renderLoadingSkeleton(message);
    }

    const isError =
      feed.loaded && (feed.errorKind === 'unavailable' || feed.errorKind === 'failed');
    const isFilteredEmpty = !isError && feed.items.length > 0 && hasActiveFilters;

    return (
      <View
        style={[styles.stateContainer, { backgroundColor: palette.surfaceCanvas }]}
        accessibilityLiveRegion="polite"
      >
        <View style={styles.stateInner}>
          <View
            style={[
              styles.stateIconBadge,
              {
                backgroundColor: isError ? palette.importantBg : palette.accentSoft,
              },
            ]}
          >
            <Ionicons
              name={
                isError
                  ? 'cloud-offline-outline'
                  : isFilteredEmpty
                    ? 'funnel-outline'
                    : 'newspaper-outline'
              }
              size={26}
              color={isError ? palette.warningBanner : palette.accentBrand}
            />
          </View>

          <Text style={[styles.stateHeading, { color: palette.textHeadline }]}>
            {isError
              ? 'Unable to load stories'
              : isFilteredEmpty
                ? 'No matching stories'
                : 'No stories yet'}
          </Text>

          <Text
            testID="news-state-message"
            style={[styles.stateText, { color: palette.textSecondary }]}
          >
            {message}
          </Text>

          {isError ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry"
              latencyLabel="news.state.retry"
              onPress={handleToolbarRefresh}
              style={[
                styles.primaryActionBtn,
                { backgroundColor: palette.accentBrand },
              ]}
            >
              <Ionicons
                name="refresh"
                size={15}
                color={palette.isDark ? '#131314' : '#ffffff'}
              />
              <Text
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={[
                  styles.primaryActionBtnText,
                  { color: palette.isDark ? '#131314' : '#ffffff' },
                ]}
              >
                Try again
              </Text>
            </Pressable>
          ) : isFilteredEmpty ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reset filters"
              latencyLabel="news.state.resetFilters"
              onPress={handleResetFilters}
              style={[
                styles.secondaryActionBtn,
                { backgroundColor: palette.accentSoft },
              ]}
            >
              <Text
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={[styles.secondaryActionBtnText, { color: palette.accentBrand }]}
              >
                Show all stories
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  };

  if (!routeBodyReady) {
    return (
      <Screen noBottomInset style={{ flex: 1, backgroundColor: palette.surfaceCanvas }}>
        {renderHeader()}
        <View style={[styles.flex, { backgroundColor: palette.surfaceCanvas }]} />
      </Screen>
    );
  }

  if (!feed.enabled) {
    return (
      <Screen noBottomInset style={{ flex: 1, backgroundColor: palette.surfaceCanvas }}>
        {renderHeader()}
        <View
          style={[
            styles.stateContainer,
            {
              backgroundColor: palette.surfaceCanvas,
              paddingLeft: 24 + insets.left,
              paddingRight: 24 + insets.right,
            },
          ]}
        >
          <View style={styles.stateInner}>
            <View
              style={[
                styles.stateIconBadge,
                { backgroundColor: palette.surfaceChipIdle },
              ]}
            >
              <Ionicons
                name="notifications-off-outline"
                size={26}
                color={palette.textSecondary}
              />
            </View>
            <Text style={[styles.stateHeading, { color: palette.textHeadline }]}>
              Market News is paused
            </Text>
            <Text
              testID="news-disabled-message"
              style={[styles.stateText, { color: palette.textSecondary }]}
            >
              {NEWS_DISABLED_MESSAGE}
            </Text>
          </View>
        </View>
      </Screen>
    );
  }

  return (
    <Screen noBottomInset style={{ flex: 1, backgroundColor: palette.surfaceCanvas }}>
      {renderHeader()}

      <NewsToolbar
        palette={palette}
        isTablet={isTablet}
        isNarrowPhone={isNarrowPhone}
        viewFilter={feed.viewFilter}
        scope={feed.scope}
        category={feed.category}
        categoryOptions={feed.categoryOptions}
        selectedSymbol={feed.selectedSymbol}
        totalCount={feed.items.length}
        visibleCount={feed.visibleItems.length}
        unreadCount={feed.unreadCount}
        importantCount={feed.importantCount}
        loading={feed.loading}
        bannerMessage={feed.bannerMessage}
        onSelectViewTab={feed.selectViewTab}
        onSelectScope={feed.setScope}
        onSelectCategory={feed.setCategory}
        onRefresh={handleToolbarRefresh}
      />

      <View
        style={[
          styles.bodyRegion,
          isTablet && styles.bodyRegionTablet,
          {
            backgroundColor: palette.surfaceCanvas,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        <View style={styles.masterPane}>
          {isTablet && !feed.stateMessage ? renderTabletTableHeader() : null}

          {feed.stateMessage ? (
            renderStateView(feed.stateMessage)
          ) : (
            <FlatList
              data={feed.visibleItems}
              extraData={listExtraData}
              keyExtractor={keyExtractor}
              renderItem={renderNewsRow}
              ListHeaderComponent={renderPhoneSectionHeader}
              style={styles.flex}
              contentContainerStyle={
                isTablet
                  ? styles.tabletListContent
                  : [
                    styles.phoneListContent,
                    { paddingBottom: Math.max(insets.bottom, 12) + 12 },
                  ]
              }
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustContentInsets={false}
              showsVerticalScrollIndicator={isTablet}
              initialNumToRender={isScreenFocused ? 6 : 4}
              maxToRenderPerBatch={6}
              updateCellsBatchingPeriod={16}
              windowSize={isScreenFocused ? 5 : 3}
              removeClippedSubviews={false}
              refreshControl={
                <RefreshControl
                  refreshing={feed.refreshing}
                  onRefresh={handlePullRefresh}
                  tintColor={palette.accentBrand}
                  colors={[palette.accentBrand]}
                />
              }
            />
          )}
        </View>

        {isTablet && feed.selectedItem ? (
          <NewsArticleReader
            item={feed.selectedItem}
            title={feed.selectedTitle}
            body={feed.selectedBody}
            palette={palette}
            mode="docked"
            chartSeries={marketCharts.seriesByItemId.get(feed.selectedItem.id) ?? null}
            onClose={feed.closeReader}
          />
        ) : null}
      </View>

      {!isTablet && feed.selectedItem ? (
        <NewsArticleReader
          item={feed.selectedItem}
          title={feed.selectedTitle}
          body={feed.selectedBody}
          palette={palette}
          mode="modal"
          bottomInset={insets.bottom}
          chartSeries={marketCharts.seriesByItemId.get(feed.selectedItem.id) ?? null}
          onClose={feed.closeReader}
        />
      ) : null}

      {isTablet ? (
        <NewsSummaryBar
          palette={palette}
          scopeLabel={feed.activeScopeLabel}
          categoryLabel={feed.activeCategoryLabel}
          unreadCount={feed.unreadCount}
          importantCount={feed.importantCount}
          bottomInset={insets.bottom}
          isTablet
        />
      ) : null}
    </Screen>
  );
});

const NEWS_FOCUS_TRANSITION_DELAY_MS = 260;

export function NewsScreen() {
  const isScreenFocused = useIsFocused();
  const transitionReady = useDeferredActiveFlag(
    isScreenFocused,
    Platform.OS === 'ios' || Platform.OS === 'android' ? NEWS_FOCUS_TRANSITION_DELAY_MS : 0,
  );
  const deferredScreenFocused = useNextFrameValue(transitionReady);
  return <NewsScreenInner isScreenFocused={deferredScreenFocused} />;
}

export const NewsTab = NewsScreen;

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 8,
    gap: 6,
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 2,
  },
  headerTitle: {
    ...TYPE.screenTitle,
  },
  headerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  headerSubtitle: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
  },
  sectionHeaderTitle: {
    fontSize: FONT_SIZE.titleSm,
    lineHeight: LINE_HEIGHT.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    ...TEXT_METRICS,
  },
  sectionHeaderCount: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  bodyRegion: {
    flex: 1,
    minHeight: 0,
  },
  bodyRegionTablet: {
    flexDirection: 'row',
  },
  masterPane: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  phoneListContent: {
    paddingBottom: 12,
  },
  tabletListContent: {
    paddingBottom: 8,
  },
  tabletHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabletSubjectHeaderCell: {
    flex: 1,
    paddingHorizontal: 12,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tabletSourceHeaderCell: {
    width: 124,
    paddingHorizontal: 10,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tabletCategoryHeaderCell: {
    width: 96,
    paddingHorizontal: 10,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tabletTimeHeaderCell: {
    width: 148,
    paddingHorizontal: 10,
  },
  tabletHeaderText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: LETTER_SPACING.overline,
    ...TEXT_METRICS,
  },

  // Skeleton Loader mirroring Hero Lead + Asymmetric Feed Rows
  skeletonWrap: {
    flex: 1,
    paddingTop: 12,
  },
  syncingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingBottom: 14,
  },
  syncingText: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  skeletonHeroBlock: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    gap: 10,
  },
  skeletonHeroCover: {
    height: 184,
    borderRadius: 16,
  },
  skeletonPublisher: {
    width: 112,
    height: 13,
    borderRadius: 6,
    marginTop: 2,
  },
  skeletonTitleWide: {
    width: '95%',
    height: 18,
    borderRadius: 7,
  },
  skeletonTitleMid: {
    width: '70%',
    height: 18,
    borderRadius: 7,
  },
  skeletonRowSplit: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 14,
  },
  skeletonRowLeft: {
    flex: 1,
    gap: 8,
  },
  skeletonPublisherSm: {
    width: 86,
    height: 12,
    borderRadius: 5,
  },
  skeletonLineWide: {
    width: '96%',
    height: 15,
    borderRadius: 6,
  },
  skeletonLineShort: {
    width: '68%',
    height: 15,
    borderRadius: 6,
  },
  skeletonThumb: {
    width: 108,
    height: 80,
    borderRadius: 12,
    flexShrink: 0,
  },
  skeletonDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
  },

  // Clean Material 3 Empty / Error / Disabled States
  stateContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  stateInner: {
    width: '100%',
    maxWidth: 320,
    alignItems: 'center',
    gap: 8,
  },
  stateIconBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  stateHeading: {
    fontSize: FONT_SIZE.title,
    lineHeight: LINE_HEIGHT.title,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  stateText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 999,
    gap: 6,
  },
  primaryActionBtnText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  secondaryActionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
  },
  secondaryActionBtnText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
});
