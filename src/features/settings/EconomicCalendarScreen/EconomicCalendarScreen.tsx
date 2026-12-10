// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the Economic Calendar screen listing upcoming and recent global
// macroeconomic releases (such as interest-rate decisions, inflation reports,
// and bank holidays) that can move currency and commodity prices.
//
// HOW IT WORKS:
// - Pre-warms calendar data during idle app boot and refreshes automatically
//   every 5 minutes while focused and in the foreground.
// - Lets traders filter events by date range ("Today", "Tomorrow", "This Week"),
//   by currency chip (USD, EUR, GBP, etc.), and by market impact level via the
//   EconomicEventFiltersSheet bottom sheet.
// - Tapping any non-all-day event expands it inline to compare Actual vs.
//   Forecast and Previous figures with colored variance arrows.
// - Keeps the first 12 rows mounted in the retained sidebar host so opening
//   the screen from the sidebar feels instantaneous, then renders remaining
//   rows via React's useDeferredValue without blocking the tap.
//
// WORDS USED:
// - Macroeconomic event / impact level: Scheduled economic news graded High,
//   Medium, Low, or Holiday depending on how strongly it tends to move markets.
// - Retained sidebar host: A screen kept mounted at the root so switching to
//   it from the sidebar drawer is instant.
// - useDeferredValue: React hook that lets heavy list updates happen right
//   after a tap finishes instead of freezing the UI.
// =============================================================================

import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

/**
 * Settings Feature UI: EconomicCalendarScreen
 *
 * Enterprise-grade economic calendar with glassmorphic cards,
 * animated impact indicators, expandable event detail panels,
 * multi-dimension filtering, and live countdown timers.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { AppMenuIcon } from '../../../ui/components/AppMenuIcon';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState, useCallback, useDeferredValue, useEffect, useRef } from 'react';
import { ActivityIndicator, FlatList, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../../ui/components/Screen';
import { IosSettingsStackBackButton } from '../../../ui/components/IosSettingsStackBackButton';
import { useRetainedRouteContentReady } from '../../../ui/components/DeferredRouteMount';
import { useActiveOrDeferredThemeMode } from '../../../state/themeMode';
import { useUIState } from '../../../state/uiState';
import { GDark, GLight, type ThemeColors } from '../../../ui/theme/glass';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../../ui/components/sidebarDrawerController';
import {
  fetchEconomicCalendarData,
  getInitialEconomicCalendarData,
  getEconomicCalendarCacheTime,
  type EconomicEvent,
  type ImpactLevel,
} from '../../../api/economicCalendar';
import {
  CURRENCY_FILTERS,
  DATE_TABS,
  IMPACT_CONFIG,
  getEventsForTab,
  parseAndDiff,
} from './eventHelpers';
import { CountryBadge, PulseDot } from './subComponents';
import { makeEconomicCalendarStyles, type EconomicCalendarStyles } from './styles';
import { useNextFrameValue } from '../../../hooks/useNextFrameValue';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { useTranslation } from '../../../i18n/useTranslation';
import { runImmediateAction } from '../../../utils/actionLatency';
import {
  EconomicEventFiltersSheet,
  type EconomicEventFiltersSheetHandle,
} from './EconomicEventFiltersSheet';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Wait 6 seconds during idle app boot before warming the economic calendar feed in the background.
const ECON_CALENDAR_IDLE_PREWARM_DELAY_MS = 6000;

// Mount the retained calendar body before it is selected so the first sidebar
// reveal is complete. Live refreshes remain focus-only.
const ECON_CALENDAR_BODY_PREWARM_DELAY_MS = 0;

// Event rows kept mounted while the calendar is hidden. This covers more than
// one screen of rows, so a Settings/sidebar tap reveals a finished list; rows
// below it join after the reveal without blocking the tap. Bounding the hidden
// list also keeps a long "This Week" selection from being retained in full.
const ECON_CALENDAR_RETAINED_EVENT_ROWS = 12;
const ECON_SEGMENT_GRADIENT_LIGHT = ['#4F46E5', '#4338CA'] as const;
const ECON_SEGMENT_GRADIENT_START = { x: 0, y: 0 } as const;
const ECON_SEGMENT_GRADIENT_END = { x: 1, y: 0 } as const;

// Grouped calendar day shapes (full section vs. row-budgeted rendered slice).
type CalendarSection = Readonly<{ date: string; events: EconomicEvent[] }>;

type RenderedCalendarSection = Readonly<{
  date: string;
  events: EconomicEvent[];

  /** Full section size, so a shortened section still reports its real count. */
  totalEvents: number;
}>;

type CalendarListItem =
  | {
      type: 'day-header';
      key: string;
      section: RenderedCalendarSection;
    }
  | {
      type: 'event';
      key: string;
      event: EconomicEvent;
      isFirst: boolean;
      isLast: boolean;
    };

const calendarListItemKey = (item: CalendarListItem) => item.key;

/** Keeps whole sections in order until the row budget is used up. */
function selectRenderedSections(
  sections: readonly CalendarSection[],
  maxEventRows: number,
): RenderedCalendarSection[] {
  const rendered: RenderedCalendarSection[] = [];
  let remainingRows = maxEventRows;
  for (const section of sections) {
    if (remainingRows <= 0) break;
    const events = section.events.length > remainingRows
      ? section.events.slice(0, remainingRows)
      : section.events;

    rendered.push({ date: section.date, events, totalEvents: section.events.length });
    remainingRows -= events.length;
  }

  return rendered;
}

/**
 * Screen displaying a calendar of upcoming global macroeconomic events and their expected market impact.
 */
export const EconomicCalendarScreenInner = React.memo(function EconomicCalendarScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  // Foreground state, retained-mount readiness, deferred theme mode, styles, and cached initial events.
  const appForeground = useAppForeground();
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused, ECON_CALENDAR_BODY_PREWARM_DELAY_MS,
  );

  const screenThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 720);
  const isDark = screenThemeMode === 'dark';
  const T = isDark ? GDark : GLight;
  const styles = useMemo(() => makeEconomicCalendarStyles(T, isDark), [T, isDark]);
  const insets = useSafeAreaInsets();
  const routeParams = useLocalSearchParams<{ from?: string }>();
  const showIosSettingsBack = (Platform.OS === 'ios' || Platform.OS === 'android') && routeParams.from === 'settings';
  const hideActionSheet = useUIState((state) => state.hideActionSheet);
  const { t } = useTranslation();
  const initialEvents = useMemo(() => getInitialEconomicCalendarData(), []);

  // Filter selections (date tab, impact levels, currency chip) and currently expanded row ID.
  const [activeTab, setActiveTab] = useState('Today');
  const [selectedImpacts, setSelectedImpacts] = useState<Set<ImpactLevel>>(new Set(['high', 'medium', 'low', 'holiday']));
  const [selectedCurrency, setSelectedCurrency] = useState('All');
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const eventFiltersSheetRef = useRef<EconomicEventFiltersSheetHandle>(null);

  // Close the filter bottom sheet whenever the screen loses focus or the app moves to the background.
  useEffect(() => {
    if (!isScreenFocused || !appForeground) eventFiltersSheetRef.current?.close();
  }, [appForeground, isScreenFocused]);

  // Calendar feed state, cache timestamp, and refs used across async fetch and polling callbacks.
  const [dataEvents, setDataEvents] = useState<EconomicEvent[]>(initialEvents);
  const [fetchError, setFetchError] = useState(false);
  const [loading, setLoading] = useState(initialEvents.length === 0);
  const [cachedAt, setCachedAt] = useState(getEconomicCalendarCacheTime);
  const dataEventsCountRef = useRef(initialEvents.length);
  const prewarmCompletedRef = useRef(false);
  const refreshRef = useRef<(forceRefresh?: boolean) => void>(() => { });

  // Keep the latest event count accessible to refs without recreating fetch callbacks.
  useEffect(() => {
    dataEventsCountRef.current = dataEvents.length;
  }, [dataEvents.length]);

  // Perform a one-time idle background fetch shortly after boot so the first visit opens with live rows.
  useEffect(() => {
    if (!routeBodyReady || !appForeground || prewarmCompletedRef.current) return;
    let disposed = false;

    // MT5-parity prewarm: this shell stays mounted (inactive) in the sidebar
    // destination host from boot. Load the verified feed with
    // LIVE events once during idle boot time so the FIRST sidebar visit
    // reveals real rows instead of kicking off a ~1s fetch on focus. The
    // fetch itself serves from the fresh cache when live data already exists.
    const prewarmTimer = setTimeout(() => {
      fetchEconomicCalendarData().then((data) => {
        if (disposed) return;
        prewarmCompletedRef.current = true;
        {
          dataEventsCountRef.current = data.length;
          setDataEvents(data);
          setFetchError(false);
          setLoading(false);
          setCachedAt(getEconomicCalendarCacheTime());
        }
      }).catch(() => undefined);
    }, ECON_CALENDAR_IDLE_PREWARM_DELAY_MS);

    return () => {
      disposed = true;
      clearTimeout(prewarmTimer);
    };
  }, [appForeground, routeBodyReady]);

  // Fetches fresh economic events from the API and updates state only if the caller is still active.
  const loadData = useCallback((isCurrent: () => boolean, forceRefresh = false) => {
    setLoading(true);
    fetchEconomicCalendarData(forceRefresh ? { forceRefresh: true } : undefined).then((data) => {
      if (!isCurrent()) return;
      dataEventsCountRef.current = data.length;
      setDataEvents(data);
      setFetchError(false);
      setCachedAt(getEconomicCalendarCacheTime());
    }).catch(() => {
      if (isCurrent()) setFetchError(true);
    }).finally(() => {
      if (isCurrent()) setLoading(false);
    });
  }, []);

  // Fetch immediately on focus (staggered by 350ms when returning from background so Frame 0
  // paints cleanly without competing with `bootstrapApp()`) and poll every 5 minutes while foregrounded.
  const prevAppForegroundRef = useRef(appForeground);
  useEffect(() => {
    const wasForeground = prevAppForegroundRef.current;
    prevAppForegroundRef.current = appForeground;
    if (!isScreenFocused || !appForeground) {
      return;
    }

    let disposed = false;
    let resumeStaggerTimer: ReturnType<typeof setTimeout> | null = null;
    const refresh = (forceRefresh = false) => loadData(() => !disposed, forceRefresh);
    refreshRef.current = refresh;
    if (!wasForeground && appForeground) {
      resumeStaggerTimer = setTimeout(() => {
        resumeStaggerTimer = null;
        if (!disposed) {
          refresh(false);
        }
      }, 350);
    } else {
      refresh(false);
    }
    const interval = setInterval(() => refresh(false), 5 * 60 * 1000);

    return () => {
      disposed = true;
      refreshRef.current = () => { };
      if (resumeStaggerTimer !== null) {
        clearTimeout(resumeStaggerTimer);
        resumeStaggerTimer = null;
      }
      clearInterval(interval);
    };
  }, [appForeground, isScreenFocused, loadData]);

  // Imperatively opens the retained Event Filters bottom sheet without re-rendering the event list.
  const openEventFilters = useCallback(() => {
    runImmediateAction('economicCalendar.filters.open', () => {
      eventFiltersSheetRef.current?.open();
    });
  }, []);

  // Applies the newly chosen impact filters inside a low-priority React transition so closing stays smooth.
  const applyEventFilters = useCallback((nextImpacts: Set<ImpactLevel>) => {
    React.startTransition(() => {
      setSelectedImpacts(nextImpacts);
    });
  }, []);

  /**
   * Opens the sidebar navigation drawer.
   */
  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  // Group events by date tab and filter them by selected impact levels and currency chip.
  const sections = useMemo(() => {
    const raw = getEventsForTab(activeTab, dataEvents);

    return raw.map((section) => ({
      ...section,
      events: section.events.filter((e) => {
        if (!selectedImpacts.has(e.impact)) return false;
        if (selectedCurrency !== 'All' && e.currency !== selectedCurrency) return false;
        return true;
      }),
    })).filter((s) => s.events.length > 0);
  }, [activeTab, selectedImpacts, selectedCurrency, dataEvents]);

  // The hidden retained layer keeps the first screenful of rows mounted, so the
  // reveal is complete in the tap frame. The remaining rows follow as a
  // deferred (interruptible) update after focus instead of blocking the tap.
  const fullListActive = useDeferredValue(isScreenFocused);
  const visibleSections = useMemo(
    () => selectRenderedSections(
      sections,
      fullListActive ? Number.POSITIVE_INFINITY : ECON_CALENDAR_RETAINED_EVENT_ROWS,
    ),
    [fullListActive, sections],
  );

  // Dark-mode gradient colors for the active Today / Tomorrow / This Week segment pill.
  const darkSegmentGradientColors = useMemo(
    () => [T.accent, T.trading.buy.active] as const,
    [T.accent, T.trading.buy.active],
  );

  // Stable expand/collapse callbacks passed to memoized event rows.
  const expandEvent = useCallback((eventId: string) => {
    setExpandedEventId(eventId);
  }, []);

  const collapseEvent = useCallback(() => {
    setExpandedEventId(null);
  }, []);

  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  useEffect(() => {
    if (!loading) setIsPullRefreshing(false);
  }, [loading]);

  const handlePullRefresh = useCallback(() => {
    setIsPullRefreshing(true);
    refreshRef.current(true);
  }, []);

  const handleRetryRefresh = useCallback(() => {
    refreshRef.current(true);
  }, []);

  const handleResetFilters = useCallback(() => {
    setSelectedCurrency('All');
    setSelectedImpacts(new Set(['high', 'medium', 'low', 'holiday']));
  }, []);

  // Flatten day headers and event rows into typed items for virtualized list rendering.
  const calendarListItems = useMemo<CalendarListItem[]>(() => {
    if ((loading && dataEvents.length === 0) || (fetchError && dataEvents.length === 0) || sections.length === 0) {
      return [];
    }

    const items: CalendarListItem[] = [];
    for (const section of visibleSections) {
      items.push({
        type: 'day-header',
        key: `day:${section.date}`,
        section,
      });
      for (let idx = 0; idx < section.events.length; idx += 1) {
        const event = section.events[idx];
        items.push({
          type: 'event',
          key: `event:${event.id}`,
          event,
          isFirst: idx === 0,
          isLast: idx === section.totalEvents - 1,
        });
      }
    }

    return items;
  }, [dataEvents.length, fetchError, loading, sections.length, visibleSections]);

  // Pause background live-quote commits while scrolling Economic Calendar on iOS.
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  // A retained list keeps its scroll offset; each visit starts from the top,
  // which is also where the retained first screenful lives.
  const eventListRef = useRef<FlatList<CalendarListItem>>(null);
  useEffect(() => {
    if (!isScreenFocused) {
      eventListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [isScreenFocused]);

  const listContentContainerStyle = useMemo(
    () => [
      styles.content,
      {
        paddingTop: 20,
        paddingBottom: Platform.OS === 'ios' ? Math.max(36, insets.bottom + 24) : 36,
      },
    ],
    [insets.bottom, styles.content],
  );

  const listHeaderComponent = useMemo(() => (
    <>
      {/* Hero filter header card: title, filter-sheet button, Today/Tomorrow/This Week tabs, currency chips */}
      <View style={styles.heroCard}>
        <View style={styles.heroContent}>
          <View style={styles.heroTitleRow}>
            <View style={styles.heroIconWrap}>
              <Ionicons name="calendar-outline" size={30} color={isDark ? T.accent : '#4F46E5'} />
            </View>
            <View style={{ flex: 1, marginLeft: 6 }}>
              <Text style={styles.heroTitle}>{t('Economic Calendar')}</Text>
              <Text style={styles.heroSub}>{t('Market events calendar')}</Text>
            </View>
            <Pressable
              style={styles.filterBtn}
              onPress={openEventFilters}
              activateOnPressIn
              activateOnTouchStart
              latencyLabel="economicCalendar.filters.open"
              unstable_pressDelay={0}
            >
              <Ionicons name="options-outline" size={16} color={isDark ? T.accent : '#4F46E5'} />
            </Pressable>
          </View>

          {/* Date range segmented control (Today, Tomorrow, This Week) */}
          <View style={styles.segmentRow}>
            {DATE_TABS.map((tab) => {
              const isActive = activeTab === tab;

              return (
                <Pressable key={tab} style={[styles.segmentBtn, isActive && styles.segmentBtnActive]} onPress={() => setActiveTab(tab)}>
                  {isActive && (
                    <LinearGradient
                      colors={isDark ? darkSegmentGradientColors : ECON_SEGMENT_GRADIENT_LIGHT}
                      start={ECON_SEGMENT_GRADIENT_START} end={ECON_SEGMENT_GRADIENT_END}
                      style={[StyleSheet.absoluteFillObject, { borderRadius: 10 }]}
                    />
                  )}
                  <Text style={[styles.segmentText, isActive && styles.segmentTextActive]}>{t(tab)}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* Horizontally scrollable currency filter pills (All, USD, EUR, GBP, ...) */}
          {Platform.OS === 'web' && (
            <style>{`
            [data-scroll="chips"]::-webkit-scrollbar { height: 4px; }
            [data-scroll="chips"]::-webkit-scrollbar-track { background: transparent; }
            [data-scroll="chips"]::-webkit-scrollbar-thumb { background: ${isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.15)'}; border-radius: 4px; }
            [data-scroll="chips"]::-webkit-scrollbar-thumb:hover { background: ${isDark ? 'rgba(255, 255, 255, 0.25)' : 'rgba(0, 0, 0, 0.25)'}; }
          `}</style>
          )}
          <ScrollView
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            delaysContentTouches={false}
            horizontal
            showsHorizontalScrollIndicator={true}
            indicatorStyle={isDark ? 'white' : 'black'}
            {...({ dataSet: { scroll: 'chips' } } as any)}
            style={styles.chipScroll}
            contentContainerStyle={styles.chipScrollContent}
          >
            {CURRENCY_FILTERS.map((cur) => {
              const isActive = selectedCurrency === cur;

              return (
                <Pressable key={cur} style={[styles.chipBtn, isActive && styles.chipBtnActive]} onPress={() => setSelectedCurrency(cur)}>
                  <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
                    {cur === 'All' ? `● ${t('All')}` : cur}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>

      {/* Non-blocking warning banner when refresh failed but cached events are still available */}
      {fetchError && dataEvents.length > 0 ? (
        <View style={{ padding: 12, gap: 8 }} accessibilityLiveRegion="polite">
          <Text style={{ color: T.textSub }}>{t('Could not refresh events. Showing cached data.')}{cachedAt ? ` ${t('Updated')}: ${new Date(cachedAt).toLocaleString()}` : ''}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Retry')} onPress={handleRetryRefresh}>
            <Text style={{ color: T.accent }}>{t('Retry')}</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  ), [
    T.accent,
    T.textSub,
    activeTab,
    cachedAt,
    darkSegmentGradientColors,
    dataEvents.length,
    fetchError,
    handleRetryRefresh,
    isDark,
    openEventFilters,
    selectedCurrency,
    styles,
    t,
  ]);

  const listEmptyComponent = useMemo(() => {
    if (loading && dataEvents.length === 0) {
      return (
        <View style={styles.emptyState} accessibilityLiveRegion="polite">
          <ActivityIndicator color={T.accent} />
          <Text style={styles.emptySub}>{t('Loading events...')}</Text>
        </View>
      );
    }

    if (fetchError && dataEvents.length === 0) {
      return (
        <View style={styles.emptyState}>
          <View style={styles.emptyIcon}>
            <Ionicons name="cloud-offline-outline" size={32} color={isDark ? '#EF4444' : '#DC2626'} />
          </View>
          <Text style={styles.emptyTitle}>{t('Unable to load events')}</Text>
          <Text style={styles.emptySub}>{t('Check your internet connection and try again')}</Text>
          <Pressable style={[styles.emptyResetBtn, { backgroundColor: isDark ? T.glass3 : 'rgba(79,70,229,0.1)' }]} onPress={handleRetryRefresh}>
            <Text style={styles.emptyResetText}>{t('Retry')}</Text>
          </Pressable>
        </View>
      );
    }

    return (
      <View style={styles.emptyState}>
        <View style={styles.emptyIcon}>
          <Ionicons name="search" size={32} color={isDark ? T.textMuted : '#CBD5E1'} />
        </View>
        <Text style={styles.emptyTitle}>{t('No events found')}</Text>
        <Text style={styles.emptySub}>{t('Try adjusting your filters or date range')}</Text>
        <Pressable style={styles.emptyResetBtn} onPress={handleResetFilters}>
          <Text style={styles.emptyResetText}>{t('Reset All Filters')}</Text>
        </Pressable>
      </View>
    );
  }, [T.accent, T.glass3, T.textMuted, dataEvents.length, fetchError, handleResetFilters, handleRetryRefresh, isDark, loading, styles, t]);

  const listRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={isPullRefreshing && loading}
        onRefresh={handlePullRefresh}
        tintColor={T.accent}
        colors={[T.accent]}
      />
    ),
    [T.accent, handlePullRefresh, isPullRefreshing, loading],
  );

  const renderCalendarItem = useCallback(({ item }: { item: CalendarListItem }) => {
    if (item.type === 'day-header') {
      const { section } = item;
      return (
        <View style={styles.dayHeader}>
          <View style={styles.dayHeaderLeft}>
            <View style={styles.dayHeaderDot} />
            <View>
              <Text style={styles.dayHeaderTitle}>{section.date}</Text>
            </View>
          </View>
          <View style={styles.dayHeaderBadge}>
            <Text style={styles.dayHeaderBadgeText}>{section.totalEvents} {t('events')}</Text>
          </View>
        </View>
      );
    }

    return (
      <EconomicEventRow
        event={item.event}
        isFirst={item.isFirst}
        isLast={item.isLast}
        expanded={expandedEventId === item.event.id}
        pulseActive={isScreenFocused && expandedEventId === item.event.id}
        styles={styles}
        T={T}
        isDark={isDark}
        t={t}
        onExpand={expandEvent}
        onCollapse={collapseEvent}
      />
    );
  }, [T, collapseEvent, expandEvent, expandedEventId, isDark, isScreenFocused, styles, t]);

  return (
    <Screen noBottomInset={Platform.OS === 'ios'} style={styles.screen}>
      {/* Top navigation header with sidebar menu trigger and screen title */}
      <View style={{
        paddingTop: insets.top,
        backgroundColor: T.bg,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: isDark ? T.borderSubtle : 'rgba(0,0,0,0.06)',
      }}>
        <View style={{ height: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 }}>
          {showIosSettingsBack ? (
            <IosSettingsStackBackButton
              color={T.text}
              latencyLabel="economicCalendar.iosBack"
              style={{ width: 46, alignItems: 'flex-start', padding: 4 }}
            />
          ) : (
            <Pressable
              onPress={handleOpenMenu}
              activateOnTouchStart={Platform.OS !== 'ios'}
              latencyLabel="economicCalendar.menu"
              unstable_pressDelay={0}
              hitSlop={15}
              style={{ width: 46, alignItems: 'flex-start', padding: 4 }}
              accessibilityRole="button"
              accessibilityLabel="Open menu"
            >
              <AppMenuIcon color={T.text} />
            </Pressable>
          )}
          <Text style={{ flex: 1, textAlign: 'center', fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.medium, color: T.text }}>
            {t('Economic Calendar')}
          </Text>
          <View style={{ width: 46 }} />
        </View>
      </View>

      {routeBodyReady ? <>
        {/* Virtualized list of economic calendar hero filters, day headers, and event cards */}
        <FlatList
          ref={eventListRef}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          style={styles.scroll}
          contentContainerStyle={listContentContainerStyle}
          showsVerticalScrollIndicator={false}
          data={calendarListItems}
          keyExtractor={calendarListItemKey}
          renderItem={renderCalendarItem}
          ListHeaderComponent={listHeaderComponent}
          ListEmptyComponent={listEmptyComponent}
          refreshControl={listRefreshControl}
          initialNumToRender={isScreenFocused ? 12 : 8}
          maxToRenderPerBatch={10}
          updateCellsBatchingPeriod={Platform.OS === 'ios' ? 50 : 16}
          windowSize={isScreenFocused ? (Platform.OS === 'ios' ? 7 : 5) : 2}
          removeClippedSubviews={Platform.OS === 'android'}
          {...iosScrollPauseHandlers}
        />

        {/* Retained slide-up Event Filters bottom sheet */}
        <EconomicEventFiltersSheet
          ref={eventFiltersSheetRef}
          selectedImpacts={selectedImpacts}
          onApply={applyEventFilters}
        />
      </> : <View style={styles.scroll} />}
    </Screen>
  );
});

// Route wrapper that reads navigation focus and defers it by 1 frame so the
// transition completes before heavier focus effects fire.
export function EconomicCalendarScreen() {
  const isScreenFocused = useIsFocused();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused);
  return <EconomicCalendarScreenInner isScreenFocused={deferredScreenFocused} />;
}

// Props accepted by each memoized EconomicEventRow card.
type EconomicEventRowProps = {
  event: EconomicEvent;
  isFirst: boolean;

  /** Position in the full section, so a shortened hidden list keeps row styles stable. */
  isLast: boolean;
  expanded: boolean;

  /** Only the expanded row animates, and only while the screen is visible. */
  pulseActive: boolean;
  styles: EconomicCalendarStyles;
  T: ThemeColors;
  isDark: boolean;
  t: (key: string) => string;
  onExpand: (eventId: string) => void;
  onCollapse: () => void;
};

// A refreshed feed rebuilds every event object. Compare what a row displays so
// an unchanged refresh (and focus/loading flips) re-renders no rows.
const isSameDisplayedEvent = (previous: EconomicEvent, next: EconomicEvent) => (
  previous === next
  || (
    previous.id === next.id
    && previous.time === next.time
    && previous.currency === next.currency
    && previous.country === next.country
    && previous.title === next.title
    && previous.impact === next.impact
    && previous.actual === next.actual
    && previous.forecast === next.forecast
    && previous.previous === next.previous
    && previous.isAllDay === next.isAllDay
  )
);

// Custom React.memo comparator ensuring rows only re-render when visible fields or expansion state change.
const areEventRowPropsEqual = (previous: EconomicEventRowProps, next: EconomicEventRowProps) => (
  previous.isFirst === next.isFirst
  && previous.isLast === next.isLast
  && previous.expanded === next.expanded
  && previous.pulseActive === next.pulseActive
  && previous.styles === next.styles
  && previous.T === next.T
  && previous.isDark === next.isDark
  && previous.t === next.t
  && previous.onExpand === next.onExpand
  && previous.onCollapse === next.onCollapse
  && isSameDisplayedEvent(previous.event, next.event)
);

/**
 * One calendar event. Declared after the screen so the screen's data hooks
 * stay free of row-only imports; memoized so a retained list is not rebuilt
 * whenever the screen re-renders.
 */
const EconomicEventRow = React.memo(function EconomicEventRow({
  event,
  isFirst,
  isLast,
  expanded,
  pulseActive,
  styles,
  T,
  isDark,
  t,
  onExpand,
  onCollapse,
}: EconomicEventRowProps) {
  const config = IMPACT_CONFIG[event.impact];
  const hasActual = !!event.actual && event.actual !== '—';
  const handleExpand = useCallback(() => {
    onExpand(event.id);
  }, [event.id, onExpand]);

  // Expanded view: shows GMT timestamp, pulsing impact pill, Actual/Forecast/Previous grid with diffs, and country.
  if (expanded && !event.isAllDay) {
    const forecastDiff = parseAndDiff(event.actual, event.forecast, T.trading.profit);
    const previousDiff = parseAndDiff(event.actual, event.previous, T.trading.profit);

    return (
      <Pressable
        style={[
          styles.eventCard,
          styles.eventCardGrouped,
          isFirst && styles.eventCardFirst,
          isLast && styles.eventCardLast,
          { padding: 12, backgroundColor: isDark ? T.glass1 : '#F8FAFC', borderWidth: 1, borderColor: isDark ? T.border : 'rgba(0,0,0,0.05)', marginBottom: isLast ? 20 : 8 },
        ]}
        onPress={onCollapse}
        unstable_pressDelay={0}
      >
        {/* Top metadata row (time, currency tag, pulsing impact badge) and full event title */}
        <View style={{ flexDirection: 'column' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
            <View style={{ width: 80 }}>
              <Text style={{ color: isDark ? T.text : '#0F172A', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] }}>
                {event.time} <Text style={{ fontSize: FONT_SIZE.xs, color: isDark ? T.textMuted : '#94A3B8', fontWeight: FONT_WEIGHT.regular }}>GMT</Text>
              </Text>
            </View>
            <View style={{ flex: 1, paddingHorizontal: 12, flexDirection: 'row' }}>
              <View style={styles.currencyTag}>
                <Text style={styles.currencyTagText}>{event.currency}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: config.color + '15', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 20 }}>
              <PulseDot color={config.color} size={5} active={pulseActive} />
              <Text style={{ marginLeft: 6, color: config.color, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.5 }}>{t(config.label).toUpperCase()}</Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
            <View style={{ width: 80 }} />
            <View style={{ flex: 1, paddingHorizontal: 12 }}>
              <Text style={{ fontSize: FONT_SIZE.xl, color: isDark ? T.text : '#0F172A', fontWeight: FONT_WEIGHT.semibold }}>{event.title}</Text>
            </View>
          </View>
        </View>

        {/* Three-column economic metrics comparison: Actual vs. Forecast vs. Previous */}
        <View style={{ flexDirection: 'row', backgroundColor: isDark ? T.glass2 : '#F1F5F9', borderRadius: 12, borderWidth: 1, borderColor: isDark ? T.border : 'rgba(0,0,0,0.05)', marginTop: 8 }}>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 6, borderRightWidth: 1, borderRightColor: isDark ? T.borderSubtle : 'rgba(0,0,0,0.05)' }}>
            <Text style={{ color: hasActual ? config.color : (isDark ? T.textDimmed : '#94A3B8'), fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.8, marginBottom: 4 }}>{t('Actual').toUpperCase()}</Text>
            <Text style={{ fontSize: FONT_SIZE.heading, fontWeight: FONT_WEIGHT.semibold, color: hasActual ? config.color : (isDark ? T.textDimmed : '#94A3B8'), fontVariant: ['tabular-nums'] }}>
              {hasActual ? event.actual : '—'}
            </Text>
          </View>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 6, borderRightWidth: 1, borderRightColor: isDark ? T.borderSubtle : 'rgba(0,0,0,0.05)' }}>
            <Text style={{ color: isDark ? T.textMuted : '#94A3B8', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.5, marginBottom: 4 }}>{t('Forecast').toUpperCase()}</Text>
            <Text style={{ color: isDark ? T.text : '#0F172A', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] }}>{event.forecast || '—'}</Text>
            {forecastDiff ? (
              <Text style={{ color: forecastDiff.color, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, marginTop: 4 }}>vs: {forecastDiff.text} {forecastDiff.symbol}</Text>
            ) : <View style={{ height: 16 }} />}
          </View>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 6 }}>
            <Text style={{ color: isDark ? T.textMuted : '#94A3B8', fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.5, marginBottom: 4 }}>{t('Previous').toUpperCase()}</Text>
            <Text style={{ color: isDark ? T.text : '#0F172A', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, fontVariant: ['tabular-nums'] }}>{event.previous || '—'}</Text>
            {previousDiff ? (
              <Text style={{ color: previousDiff.color, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, marginTop: 4 }}>vs: {previousDiff.text} {previousDiff.symbol}</Text>
            ) : <View style={{ height: 16 }} />}
          </View>
        </View>

        <View style={{ alignItems: 'flex-end', marginTop: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Ionicons name="location-outline" size={14} color={isDark ? T.textMuted : '#94A3B8'} />
            <Text style={{ color: isDark ? T.textSub : '#475569', fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium }}>{event.country}</Text>
          </View>
        </View>
      </Pressable>
    );
  }

  // Collapsed compact row: time (or All Day pill), country + currency tags, event title, and latest value preview.
  return (
    <Pressable
      style={[
        styles.eventCard,
        styles.eventCardGrouped,
        isFirst && styles.eventCardFirst,
        isLast && styles.eventCardLast,
        !isLast && styles.eventCardNotLast,
      ]}
      onPress={handleExpand}
      unstable_pressDelay={0}
    >
      <View style={styles.eventRow}>
        <View style={styles.timeBlock}>
          {event.isAllDay ? (
            <View style={styles.allDayPill}>
              <Ionicons name="calendar" size={10} color="#8B5CF6" />
              <Text style={styles.allDayText}>{t('All Day').toUpperCase()}</Text>
            </View>
          ) : (
            <Text style={styles.timeText}>{event.time}</Text>
          )}
        </View>

        <View style={styles.eventInfo}>
          <View style={styles.eventMetaRow}>
            <CountryBadge country={event.country} />
            <View style={styles.currencyTag}>
              <Text style={styles.currencyTagText}>{event.currency}</Text>
            </View>
          </View>
          <Text style={[styles.eventTitle, event.impact === 'holiday' && styles.eventTitleHoliday]} numberOfLines={1}>
            {event.title}
          </Text>
        </View>

        {!event.isAllDay && (
          <View style={styles.valuePreview}>
            {hasActual ? (
              <>
                <Text style={[styles.previewActual, { color: config.color }]}>{event.actual}</Text>
                <Text style={styles.previewLabel}>{t('Actual')}</Text>
              </>
            ) : event.forecast && event.forecast !== '—' ? (
              <>
                <Text style={styles.previewForecast}>{event.forecast}</Text>
                <Text style={styles.previewLabel}>{t('Forecast')}</Text>
              </>
            ) : (
              <>
                <Ionicons name="time-outline" size={14} color={isDark ? T.textDimmed : '#94A3B8'} />
                <Text style={styles.previewLabel}>{t('Pending')}</Text>
              </>
            )}
          </View>
        )}
      </View>
    </Pressable>
  );
}, areEventRowPropsEqual);
