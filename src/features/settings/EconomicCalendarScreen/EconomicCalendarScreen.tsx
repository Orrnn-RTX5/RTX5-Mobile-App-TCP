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
// - Tapping any non-holiday event expands it inline to compare Actual vs.
//   Forecast and Previous figures with colored variance arrows, plus its
//   recent release history when the backend provides one.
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
  fetchEconomicEventHistory,
  getInitialEconomicCalendarData,
  getEconomicCalendarCacheTime,
  resolveActiveCalendarEndpointContext,
  type EconomicEvent,
  type ImpactLevel,
} from '../../../api/economicCalendar';
import { subscribeActiveBrokerSession } from '../../../state/activeBrokerSession';
import { subscribePublicBrokerContext } from '../../../state/publicBrokerContext';
import { subscribeTcpBrokerSwitch } from '../../../state/tcpBrokerSwitchEvents';
import {
  CURRENCY_FILTERS,
  DATE_TABS,
  IMPACT_CONFIG,
  formatCalendarUtcClock,
  formatHistoryReleaseDate,
  getDayRelativeTag,
  getEventsForTab,
  getTabEventCounts,
  isPureHolidayEvent,
  resolveEventMetricDiff,
  summarizeCalendarEvents,
} from './eventHelpers';
import { CountryBadge, ImpactSignalBars, PulseDot } from './subComponents';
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
type CalendarSection = Readonly<{ date: string; shortDate: string; dateKey: string; events: EconomicEvent[] }>;

type RenderedCalendarSection = Readonly<{
  date: string;
  shortDate: string;
  dateKey: string;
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

    rendered.push({ date: section.date, shortDate: section.shortDate, dateKey: section.dateKey, events, totalEvents: section.events.length });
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
  const [fetchErrorKind, setFetchErrorKind] = useState<'unavailable' | 'failed' | null>(null);
  const [loading, setLoading] = useState(initialEvents.length === 0);
  const [cachedAt, setCachedAt] = useState(getEconomicCalendarCacheTime);
  const dataEventsCountRef = useRef(initialEvents.length);
  const prewarmCompletedRef = useRef(false);
  const loadRequestSeqRef = useRef(0);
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
    const prewarmSeq = loadRequestSeqRef.current;
    const prewarmTimer = setTimeout(() => {
      fetchEconomicCalendarData().then((data) => {
        if (disposed || loadRequestSeqRef.current !== prewarmSeq) return;
        prewarmCompletedRef.current = true;
        {
          dataEventsCountRef.current = data.length;
          setDataEvents(data);
          setFetchError(false);
          setFetchErrorKind(null);
          setLoading(false);
          setCachedAt(getEconomicCalendarCacheTime());
        }
      }).catch(() => {
        // Background idle prewarm must never poison the error state before the
        // user opens Economic Calendar; focus-driven `loadData` handles errors.
      });
    }, ECON_CALENDAR_IDLE_PREWARM_DELAY_MS);

    return () => {
      disposed = true;
      clearTimeout(prewarmTimer);
    };
  }, [appForeground, routeBodyReady]);

  // Fetches fresh economic events from the API and updates state only if this
  // request is still the latest active load (preventing stale pre-switch
  // responses or errors from overwriting a newer broker's live events).
  const loadData = useCallback((isCurrent: () => boolean, forceRefresh = false) => {
    const requestSeq = ++loadRequestSeqRef.current;
    const isLatest = () => isCurrent() && loadRequestSeqRef.current === requestSeq;
    setLoading(true);
    fetchEconomicCalendarData(forceRefresh ? { forceRefresh: true } : undefined).then((data) => {
      if (!isLatest()) return;
      if (data.length > 0) prewarmCompletedRef.current = true;
      dataEventsCountRef.current = data.length;
      setDataEvents(data);
      setFetchError(false);
      setFetchErrorKind(null);
      setCachedAt(getEconomicCalendarCacheTime());
    }).catch((err) => {
      if (!isLatest()) return;
      const errorKind = (err as { kind?: string } | null)?.kind;
      setFetchErrorKind(errorKind === 'unavailable' ? 'unavailable' : 'failed');
      setFetchError(true);
    }).finally(() => {
      if (isLatest()) setLoading(false);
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

  // Track whether the user explicitly chose a date tab so an empty "Today"
  // (e.g. weekends or quiet days) can cleanly auto-show "This Week" once live
  // events arrive without fighting manual tab selection.
  const userSelectedTabRef = useRef(false);
  const handleSelectDateTab = useCallback((tab: string) => {
    userSelectedTabRef.current = true;
    setActiveTab(tab);
  }, []);

  // Reloads this broker's live calendar when the active broker session, the
  // public guest broker context, or the loopback TCP bridge target changes
  // while the screen stays mounted.
  useEffect(() => {
    const handleBrokerContextChange = (allowReload: boolean, forceReload = false) => {
      loadRequestSeqRef.current += 1;
      const nextInitial = getInitialEconomicCalendarData();
      userSelectedTabRef.current = false;
      dataEventsCountRef.current = nextInitial.length;
      setExpandedEventId(null);
      setDataEvents(nextInitial);
      setCachedAt(getEconomicCalendarCacheTime());
      setFetchError(false);
      setFetchErrorKind(null);
      if (allowReload && isScreenFocused && appForeground) {
        if (nextInitial.length === 0) setLoading(true);
        refreshRef.current(forceReload);
      }
    };
    const unsubscribeSession = subscribeActiveBrokerSession((sessionEvent) => {
      if (sessionEvent.type === 'activated') {
        handleBrokerContextChange(true, true);
      } else if (sessionEvent.type === 'transition') {
        handleBrokerContextChange(resolveActiveCalendarEndpointContext() !== null, true);
      }
    });
    const unsubscribePublic = subscribePublicBrokerContext(() => handleBrokerContextChange(true, true));
    const unsubscribeTcpBridge = subscribeTcpBrokerSwitch(() =>
      handleBrokerContextChange(resolveActiveCalendarEndpointContext() !== null, true),
    );
    return () => {
      unsubscribeSession();
      unsubscribePublic();
      unsubscribeTcpBridge();
    };
  }, [appForeground, isScreenFocused]);

  // Applies the newly chosen impact filters inside a low-priority React transition so closing stays smooth.
  const applyEventFilters = useCallback((nextImpacts: Set<ImpactLevel>) => {
    React.startTransition(() => {
      setSelectedImpacts(nextImpacts);
    });
  }, []);

  /**
   * Opens the sidebar navigation drawer.
   */
  const handleOpenMenu = useCallback(() => { openSidebarDrawerImmediately(); scheduleAfterSidebarOpenVisual(hideActionSheet); }, [hideActionSheet]);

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

  // Per-tab visible counts for the segmented control badges.
  const tabCounts = useMemo(
    () => getTabEventCounts(dataEvents, selectedImpacts, selectedCurrency),
    [dataEvents, selectedImpacts, selectedCurrency],
  );

  // When live events load and Today has no scheduled releases (such as weekends
  // or quiet sessions) while This Week has live events, automatically reveal
  // This Week unless the user explicitly selected a tab.
  useEffect(() => {
    if (
      userSelectedTabRef.current ||
      activeTab !== 'Today' ||
      dataEvents.length === 0
    ) {
      return;
    }
    if ((tabCounts['Today'] ?? 0) === 0 && (tabCounts['This Week'] ?? 0) > 0) {
      setActiveTab('This Week');
    }
  }, [activeTab, dataEvents.length, tabCounts]);

  // Volatility summary for the current tab's visible events, shown as KPI pills.
  const visibleSummary = useMemo(
    () => summarizeCalendarEvents(sections.flatMap((section) => section.events)),
    [sections],
  );

  // Compact UTC sync clock for the control deck footer.
  const syncLabel = cachedAt ? formatCalendarUtcClock(cachedAt) : null;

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

  const handleViewThisWeek = useCallback(() => {
    handleSelectDateTab('This Week');
  }, [handleSelectDateTab]);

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
        paddingTop: 14,
        paddingBottom: Platform.OS === 'ios' ? Math.max(36, insets.bottom + 24) : 36,
      },
    ],
    [insets.bottom, styles.content],
  );

  const listHeaderComponent = useMemo(() => (
    <>
      {/* Institutional control deck: KPI utility strip, filter button, date tabs, currency rail, sync footer */}
      <View style={styles.heroCard}>
        <View style={styles.heroContent}>
          <View style={styles.utilityStrip}>
            <View style={styles.kpiRow}>
              <View style={styles.kpiPill}>
                <View style={[styles.kpiDot, { backgroundColor: '#EF4444' }]} />
                <Text style={styles.kpiLabel}>{t('High')}</Text>
                <Text style={styles.kpiCount}>{visibleSummary.high}</Text>
              </View>
              <View style={styles.kpiPill}>
                <View style={[styles.kpiDot, { backgroundColor: '#F59E0B' }]} />
                <Text style={styles.kpiLabel}>{t('Medium')}</Text>
                <Text style={styles.kpiCount}>{visibleSummary.medium}</Text>
              </View>
              <View style={styles.kpiPill}>
                <View style={[styles.kpiDot, { backgroundColor: '#10B981' }]} />
                <Text style={styles.kpiLabel}>{t('Released')}</Text>
                <Text style={styles.kpiCount}>{visibleSummary.released}/{visibleSummary.total}</Text>
              </View>
            </View>
            <Pressable
              style={styles.filterBtn}
              onPress={openEventFilters}
              activateOnPressIn
              activateOnTouchStart
              latencyLabel="economicCalendar.filters.open"
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={t('Event Filters')}
            >
              <Ionicons name="options-outline" size={17} color={isDark ? T.accent : '#4F46E5'} />
              {selectedImpacts.size < 4 ? (
                <View style={styles.filterBtnBadge}>
                  <Text style={styles.filterBtnBadgeText}>{4 - selectedImpacts.size}</Text>
                </View>
              ) : null}
            </Pressable>
          </View>

          {/* Date range segmented control (Today, Tomorrow, This Week) */}
          <View style={styles.segmentRow}>
            {DATE_TABS.map((tab) => {
              const isActive = activeTab === tab;

              return (
                <Pressable key={tab} style={[styles.segmentBtn, isActive && styles.segmentBtnActive]} onPress={() => handleSelectDateTab(tab)}>
                  {isActive && (
                    <LinearGradient
                      colors={isDark ? darkSegmentGradientColors : ECON_SEGMENT_GRADIENT_LIGHT}
                      start={ECON_SEGMENT_GRADIENT_START} end={ECON_SEGMENT_GRADIENT_END}
                      style={[StyleSheet.absoluteFillObject, { borderRadius: 10 }]}
                    />
                  )}
                  <View style={styles.segmentBtnInner}>
                    <Text style={[styles.segmentText, isActive && styles.segmentTextActive]}>{t(tab)}</Text>
                    {dataEvents.length > 0 ? (
                      <View style={[styles.segmentCountBadge, isActive && styles.segmentCountBadgeActive]}>
                        <Text style={[styles.segmentCountText, isActive && styles.segmentCountTextActive]}>{tabCounts[tab] ?? 0}</Text>
                      </View>
                    ) : null}
                  </View>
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
            showsHorizontalScrollIndicator={Platform.OS === 'web'}
            indicatorStyle={isDark ? 'white' : 'black'}
            {...({ dataSet: { scroll: 'chips' } } as any)}
            style={styles.chipScroll}
            contentContainerStyle={styles.chipScrollContent}
          >
            {CURRENCY_FILTERS.map((cur) => {
              const isActive = selectedCurrency === cur;

              return (
                <Pressable key={cur} style={[styles.chipBtn, isActive && styles.chipBtnActive]} onPress={() => setSelectedCurrency(cur)}>
                  {isActive ? <View style={[styles.chipActiveDot, { backgroundColor: '#10B981' }]} /> : null}
                  <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
                    {cur === 'All' ? t('All') : cur}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {syncLabel ? (
            <View style={styles.syncFooter}>
              <View style={styles.syncDot} />
              <Text style={styles.syncText}>{t('Updated')} {syncLabel}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Non-blocking warning banner when refresh failed but cached events are still available */}
      {fetchError && dataEvents.length > 0 ? (
        <View style={styles.warnBanner} accessibilityLiveRegion="polite">
          <View style={styles.warnIconWrap}>
            <Ionicons name="warning-outline" size={18} color={isDark ? '#FCD34D' : '#D97706'} />
          </View>
          <View style={styles.warnTextWrap}>
            <Text style={styles.warnTitle}>{t('Could not refresh events. Showing cached data.')}</Text>
            {syncLabel ? <Text style={styles.warnSub}>{t('Updated')}: {syncLabel}</Text> : null}
          </View>
          <Pressable
            style={styles.warnRetryBtn}
            accessibilityRole="button"
            accessibilityLabel={t('Retry')}
            onPress={handleRetryRefresh}
            unstable_pressDelay={0}
          >
            <Text style={styles.warnRetryText}>{t('Retry')}</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  ), [
    T.accent,
    activeTab,
    darkSegmentGradientColors,
    dataEvents.length,
    fetchError,
    handleRetryRefresh,
    handleSelectDateTab,
    isDark,
    openEventFilters,
    selectedCurrency,
    selectedImpacts,
    styles,
    syncLabel,
    t,
    tabCounts,
    visibleSummary,
  ]);

  const listEmptyComponent = useMemo(() => {
    if (loading && dataEvents.length === 0) {
      return (
        <View accessibilityLiveRegion="polite">
          {[0, 1, 2].map((index) => (
            <View key={index} style={styles.skeletonCard}>
              <View style={styles.skeletonMetaRow}>
                <View style={[styles.skeletonBlock, { width: 52 }]} />
                <View style={[styles.skeletonBlock, { width: 26, height: 18 }]} />
                <View style={[styles.skeletonBlock, { width: 44 }]} />
              </View>
              <View style={[styles.skeletonBlock, { width: '82%', height: 14 }]} />
              <View style={[styles.skeletonBlock, { width: '58%' }]} />
            </View>
          ))}
          <View style={styles.loadingRow}>
            <ActivityIndicator color={T.accent} />
            <Text style={styles.emptySub}>{t('Loading events...')}</Text>
          </View>
        </View>
      );
    }

    if (fetchError && dataEvents.length === 0) {
      const isUnavailable = fetchErrorKind === 'unavailable';
      return (
        <View style={styles.emptyState}>
          <View style={styles.emptyIcon}>
            <Ionicons name="cloud-offline-outline" size={32} color={isDark ? '#EF4444' : '#DC2626'} />
          </View>
          <Text style={styles.emptyTitle}>
            {isUnavailable ? t('Calendar service is temporarily unavailable') : t('Unable to load events')}
          </Text>
          <Text style={styles.emptySub}>
            {isUnavailable ? t('Please try again in a moment') : t('Check your internet connection and try again')}
          </Text>
          <View style={styles.emptyActionsRow}>
            <Pressable
              style={[styles.emptyPrimaryBtn, loading && styles.refreshBtnDisabled]}
              onPress={handleRetryRefresh}
              disabled={loading}
              unstable_pressDelay={0}
            >
              <Text style={styles.emptyPrimaryText}>{loading ? t('Retrying...') : t('Retry')}</Text>
            </Pressable>
          </View>
        </View>
      );
    }

    const filtersNarrowed = selectedCurrency !== 'All' || selectedImpacts.size < 4;
    const showWeekSwitch = !filtersNarrowed && (activeTab === 'Today' || activeTab === 'Tomorrow');

    return (
      <View style={styles.emptyState}>
        <View style={styles.emptyIcon}>
          <Ionicons name="search" size={32} color={isDark ? T.textMuted : '#CBD5E1'} />
        </View>
        <Text style={styles.emptyTitle}>{t('No events found')}</Text>
        <Text style={styles.emptySub}>{t('Try adjusting your filters or date range')}</Text>
        <View style={styles.emptyActionsRow}>
          {filtersNarrowed ? (
            <Pressable style={styles.emptyResetBtn} onPress={handleResetFilters} unstable_pressDelay={0}>
              <Text style={styles.emptyResetText}>{t('Reset All Filters')}</Text>
            </Pressable>
          ) : null}
          {showWeekSwitch ? (
            <Pressable style={styles.emptyPrimaryBtn} onPress={handleViewThisWeek} unstable_pressDelay={0}>
              <Text style={styles.emptyPrimaryText}>{t('View This Week')}</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={filtersNarrowed || showWeekSwitch ? styles.emptySecondaryBtn : styles.emptyResetBtn}
            onPress={handleRetryRefresh}
            disabled={loading}
            unstable_pressDelay={0}
          >
            <Text style={filtersNarrowed || showWeekSwitch ? styles.emptySecondaryText : styles.emptyResetText}>{t('Refresh')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }, [T.accent, T.textMuted, activeTab, dataEvents.length, fetchError, fetchErrorKind, handleResetFilters, handleRetryRefresh, handleViewThisWeek, isDark, loading, selectedCurrency, selectedImpacts, styles, t]);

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
      const relativeTag = getDayRelativeTag(section.dateKey);
      return (
        <View style={styles.dayHeader}>
          <View style={styles.dayHeaderLeft}>
            <View style={styles.dayHeaderDot} />
            <Text style={styles.dayHeaderTitle}>{section.date}</Text>
            {relativeTag ? (
              <View style={styles.dayRelativeBadge}>
                <Text style={styles.dayRelativeBadgeText}>{relativeTag}</Text>
              </View>
            ) : null}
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
        historyActive={isScreenFocused && appForeground}
        styles={styles}
        T={T}
        isDark={isDark}
        t={t}
        onExpand={expandEvent}
        onCollapse={collapseEvent}
      />
    );
  }, [T, appForeground, collapseEvent, expandEvent, expandedEventId, isDark, isScreenFocused, styles, t]);

  return (
    <Screen noBottomInset={Platform.OS === 'ios'} style={styles.screen}>
      {/* Sticky terminal header with menu trigger, title with UTC badge, and refresh action */}
      <View style={[styles.headerBar, { paddingTop: insets.top }]}>
        <View style={styles.headerRow}>
          {showIosSettingsBack ? (
            <View style={styles.headerSide}>
              <IosSettingsStackBackButton
                color={T.text}
                latencyLabel="economicCalendar.iosBack"
                style={{ width: 46, alignItems: 'flex-start', padding: 4 }}
              />
            </View>
          ) : (
            <View style={styles.headerSide}>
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
            </View>
          )}
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>{t('Economic Calendar')}</Text>
            <View style={styles.utcBadge}>
              <Text style={styles.utcBadgeText}>UTC</Text>
            </View>
          </View>
          <View style={styles.headerSideRight}>
            <Pressable
              style={[styles.refreshBtn, loading && styles.refreshBtnDisabled]}
              onPress={handleRetryRefresh}
              disabled={loading}
              latencyLabel="economicCalendar.refresh"
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={t('Refresh')}
              accessibilityState={{ disabled: loading }}
            >
              {loading ? (
                <ActivityIndicator size="small" color={T.accent} />
              ) : (
                <Ionicons name="refresh-outline" size={18} color={isDark ? T.textSub : '#475569'} />
              )}
            </Pressable>
          </View>
        </View>
      </View>

      {routeBodyReady ? <>
        {/* Virtualized list of economic calendar controls, day headers, and event cards */}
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
          // Keep false on Android Fabric: transitioning data from [] -> populated
          // rows beneath a tall ListHeaderComponent can leave cards clipped out
          // of view when removeClippedSubviews is enabled.
          removeClippedSubviews={false}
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

  /** Expanded history loading stays on while the screen is focused and foregrounded. */
  historyActive: boolean;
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
    && previous.date === next.date
    && previous.period === next.period
    && previous.source === next.source
    && previous.surpriseDirection === next.surpriseDirection
    && previous.backendId === next.backendId
    && previous.actualNum === next.actualNum
    && previous.forecastNum === next.forecastNum
    && previous.previousNum === next.previousNum
  )
);

// Custom React.memo comparator ensuring rows only re-render when visible fields or expansion state change.
const areEventRowPropsEqual = (previous: EconomicEventRowProps, next: EconomicEventRowProps) => (
  previous.isFirst === next.isFirst
  && previous.isLast === next.isLast
  && previous.expanded === next.expanded
  && previous.pulseActive === next.pulseActive
  && previous.historyActive === next.historyActive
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
  historyActive,
  styles,
  T,
  isDark,
  t,
  onExpand,
  onCollapse,
}: EconomicEventRowProps) {
  const config = IMPACT_CONFIG[event.impact];
  const hasActual = !!event.actual && event.actual !== '—';
  const isPureHoliday = isPureHolidayEvent(event);
  const showAllDay = event.isAllDay || event.impact === 'holiday' || !event.time;
  const showExpandedAllDay = event.isAllDay || !event.time;
  const forecastDiff = resolveEventMetricDiff(event, 'forecast', T.trading.profit);
  const previousDiff = resolveEventMetricDiff(event, 'previous', T.trading.profit);
  const handleExpand = useCallback(() => {
    onExpand(event.id);
  }, [event.id, onExpand]);

  // Lazily loads recent releases only while this row stays expanded on a
  // focused, foregrounded screen; failures simply leave the table hidden.
  const [historyEvents, setHistoryEvents] = useState<EconomicEvent[]>([]);
  const [showAllHistory, setShowAllHistory] = useState(false);
  useEffect(() => {
    if (expanded && !isPureHoliday && historyActive && typeof event.backendId === 'number' && event.backendId > 0) {
      const controller = new AbortController();
      let cancelled = false;
      fetchEconomicEventHistory(event.backendId, { limit: 20, signal: controller.signal }).then((history) => {
        if (cancelled || controller.signal.aborted) return;
        setHistoryEvents(Array.isArray(history) ? history : []);
      }).catch(() => {
        if (!cancelled) setHistoryEvents([]);
      });
      return () => {
        cancelled = true;
        controller.abort();
      };
    }
    setHistoryEvents((current) => (current.length > 0 ? [] : current));
    setShowAllHistory(false);
    return undefined;
  }, [expanded, historyActive, isPureHoliday, event.backendId]);

  // Expanded analytical detail: large UTC time, pulsing impact pill, full title,
  // three-column Actual/Forecast/Previous matrix with variance pills, and country footer.
  if (expanded && !isPureHoliday) {
    return (
      <Pressable
        style={[
          styles.eventCard,
          styles.eventCardGrouped,
          isFirst && styles.eventCardFirst,
          styles.eventCardExpanded,
          {
            borderWidth: 1,
            borderColor: config.color + '55',
            backgroundColor: isDark ? T.glass1 : '#F8FAFC',
            marginTop: isFirst ? 0 : 6,
            marginBottom: isLast ? 20 : 6,
            borderRadius: 14,
          },
        ]}
        onPress={onCollapse}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        <View style={[styles.impactRail, { backgroundColor: config.color }]} />
        <View style={styles.expandedCardInner}>
          <View style={styles.expandedHeaderRow}>
            {showExpandedAllDay ? (
              <View style={[styles.allDayEventPill, { backgroundColor: config.color + '18', borderColor: config.color + '45' }]}>
                <Ionicons name="calendar" size={10} color={config.color} />
                <Text style={[styles.allDayEventText, { color: config.color }]}>{t('All Day').toUpperCase()}</Text>
              </View>
            ) : (
              <Text style={styles.expandedTime}>
                {event.time} <Text style={styles.expandedTimeSuffix}>UTC</Text>
              </Text>
            )}
            <CountryBadge country={event.country} />
            <View style={styles.currencyTag}>
              <Text style={styles.currencyTagText}>{event.currency}</Text>
            </View>
            {event.period ? (
              <View style={styles.periodTag}>
                <Text style={styles.periodTagText}>{event.period}</Text>
              </View>
            ) : null}
            <ImpactSignalBars impact={event.impact} isDark={isDark} />
            <View style={styles.metaSpacer} />
            <View style={[styles.impactPill, { backgroundColor: config.color + '18' }]}>
              <PulseDot color={config.color} size={5} active={pulseActive} />
              <Text style={[styles.impactPillText, { color: config.color }]}>{t(config.label).toUpperCase()}</Text>
            </View>
            <Ionicons name="chevron-up" size={16} color={isDark ? T.textMuted : '#94A3B8'} />
          </View>

          <Text style={styles.expandedTitle}>{event.title}</Text>

          <View style={styles.valuesGrid}>
            <View style={[styles.valueCell, styles.valueCellBorder]}>
              <Text style={styles.valueCellLabel}>{t('Actual').toUpperCase()}</Text>
              <Text style={[styles.valueCellData, { color: hasActual ? config.color : (isDark ? T.textDimmed : '#94A3B8') }]}>
                {hasActual ? event.actual : '—'}
              </Text>
              <View style={styles.varianceSpacer} />
            </View>
            <View style={[styles.valueCell, styles.valueCellBorder]}>
              <Text style={styles.valueCellLabel}>{t('Forecast').toUpperCase()}</Text>
              <Text style={styles.valueCellData}>{event.forecast || '—'}</Text>
              {forecastDiff ? (
                <View style={[styles.variancePill, { backgroundColor: forecastDiff.color + '18' }]}>
                  <Text style={[styles.variancePillText, { color: forecastDiff.color }]}>
                    {forecastDiff.symbol === '=' ? `${t('vs Fcst')} ${forecastDiff.text}` : `${t('vs Fcst')} ${forecastDiff.text} ${forecastDiff.symbol}`}
                  </Text>
                </View>
              ) : <View style={styles.varianceSpacer} />}
            </View>
            <View style={styles.valueCell}>
              <Text style={styles.valueCellLabel}>{t('Previous').toUpperCase()}</Text>
              <Text style={styles.valueCellData}>{event.previous || '—'}</Text>
              {previousDiff ? (
                <View style={[styles.variancePill, { backgroundColor: previousDiff.color + '18' }]}>
                  <Text style={[styles.variancePillText, { color: previousDiff.color }]}>
                    {previousDiff.symbol === '=' ? `${t('vs Prev')} ${previousDiff.text}` : `${t('vs Prev')} ${previousDiff.text} ${previousDiff.symbol}`}
                  </Text>
                </View>
              ) : <View style={styles.varianceSpacer} />}
            </View>
          </View>

          <View style={styles.expandedMeta}>
            <View style={styles.expandedMetaRight}>
              <Ionicons name="location-outline" size={14} color={isDark ? T.textMuted : '#94A3B8'} />
              <Text style={styles.expandedMetaText}>{event.country}</Text>
              {event.source ? (
                <View style={styles.sourcePill}>
                  <Text style={styles.sourcePillText}>{event.source.toUpperCase()}</Text>
                </View>
              ) : null}
            </View>
            {hasActual ? (
              <View style={[styles.statusPill, { backgroundColor: 'rgba(16,185,129,0.12)' }]}>
                <Text style={[styles.statusPillText, { color: '#10B981' }]}>{t('Released')}</Text>
              </View>
            ) : (
              <View style={[styles.statusPill, { backgroundColor: isDark ? T.glass3 : 'rgba(79,70,229,0.08)' }]}>
                <Text style={[styles.statusPillText, { color: isDark ? T.accent : '#4F46E5' }]}>{t('Scheduled')}</Text>
              </View>
            )}
          </View>

          {historyEvents.length > 0 ? (
            <View style={styles.historyBox}>
              <View style={styles.historyHeaderRow}>
                <Text style={styles.historyTitle}>{t('Recent Releases')}</Text>
                <Text style={styles.expandedMetaText}>{historyEvents.length}</Text>
              </View>
              <View style={styles.historyTableHeader}>
                <Text style={styles.historyCellDate}>{t('Date').toUpperCase()}</Text>
                <Text style={styles.historyCellVal}>{t('Actual').toUpperCase()}</Text>
                <Text style={styles.historyCellVal}>{t('Forecast').toUpperCase()}</Text>
                <Text style={styles.historyCellVal}>{t('Previous').toUpperCase()}</Text>
              </View>
              {(showAllHistory ? historyEvents : historyEvents.slice(0, 5)).map((historyEvent, historyIndex) => (
                <View key={historyEvent.id ? `${historyEvent.id}-${historyIndex}` : `history-${historyIndex}`} style={styles.historyRow}>
                  <Text style={styles.historyCellDate}>{formatHistoryReleaseDate(historyEvent) || '—'}</Text>
                  <Text style={styles.historyCellVal}>{historyEvent.actual || '—'}</Text>
                  <Text style={styles.historyCellVal}>{historyEvent.forecast || '—'}</Text>
                  <Text style={styles.historyCellVal}>{historyEvent.previous || '—'}</Text>
                </View>
              ))}
              {historyEvents.length > 5 ? (
                <Pressable
                  style={styles.historyToggleBtn}
                  onPress={() => setShowAllHistory((current) => !current)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={showAllHistory ? t('Show less') : `${t('Show all')} (${historyEvents.length})`}
                >
                  <Text style={styles.historyToggleText}>
                    {showAllHistory ? t('Show less') : `${t('Show all')} (${historyEvents.length})`}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  }

  const actualHighlightColor = forecastDiff ? forecastDiff.color : config.color;

  // Collapsed scannable row: impact rail, meta row with signal bars and release pill,
  // two-line title, and an inline Actual/Forecast/Previous mini metrics strip.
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
      disabled={isPureHoliday}
      unstable_pressDelay={0}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
    >
      <View style={[styles.impactRail, { backgroundColor: config.color }]} />
      <View style={styles.eventRow}>
        <View style={styles.timeBlock}>
          {showAllDay ? (
            <View style={[styles.allDayCompactPill, { backgroundColor: config.color + '18', borderColor: config.color + '45' }]}>
              <Text style={[styles.allDayCompactText, { color: config.color }]} numberOfLines={1}>
                {t('All Day').toUpperCase()}
              </Text>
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
            {event.period ? (
              <View style={styles.periodTag}>
                <Text style={styles.periodTagText}>{event.period}</Text>
              </View>
            ) : null}
            <ImpactSignalBars impact={event.impact} isDark={isDark} />
            <View style={styles.metaSpacer} />
            {isPureHoliday ? (
              <View style={styles.holidayPill}>
                <Text style={styles.holidayPillText}>{t('Holiday')}</Text>
              </View>
            ) : forecastDiff ? (
              <View style={[styles.deltaPill, { backgroundColor: forecastDiff.color + '18' }]}>
                <Text style={[styles.deltaPillText, { color: forecastDiff.color }]}>
                  {forecastDiff.symbol === '=' ? forecastDiff.text : `${forecastDiff.text} ${forecastDiff.symbol}`}
                </Text>
              </View>
            ) : hasActual ? (
              <View style={styles.releasedPill}>
                <Text style={styles.releasedPillText}>{t('Released')}</Text>
              </View>
            ) : (
              <View style={styles.upcomingPill}>
                <Text style={styles.upcomingPillText}>{t('Upcoming')}</Text>
              </View>
            )}
            {!isPureHoliday ? (
              <Ionicons name="chevron-down" size={15} color={isDark ? T.textDimmed : '#94A3B8'} />
            ) : null}
          </View>
          <Text style={[styles.eventTitle, event.impact === 'holiday' && styles.eventTitleHoliday]} numberOfLines={2}>
            {event.title}
          </Text>
          {!isPureHoliday ? (
            <View style={styles.miniMetrics}>
              <View style={[styles.miniMetric, styles.miniMetricBorder]}>
                <Text style={styles.miniMetricLabel}>{t('ACT')}</Text>
                <Text style={[styles.miniMetricValue, hasActual && { color: actualHighlightColor }]}>
                  {hasActual ? event.actual : '—'}
                </Text>
              </View>
              <View style={[styles.miniMetric, styles.miniMetricBorder]}>
                <Text style={styles.miniMetricLabel}>{t('FCST')}</Text>
                <Text style={styles.miniMetricValue}>{event.forecast || '—'}</Text>
              </View>
              <View style={styles.miniMetric}>
                <Text style={styles.miniMetricLabel}>{t('PREV')}</Text>
                <Text style={styles.miniMetricValue}>{event.previous || '—'}</Text>
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}, areEventRowPropsEqual);
