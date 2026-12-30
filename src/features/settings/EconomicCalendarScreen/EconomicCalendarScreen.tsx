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
// - Displays Actual, Forecast, and Previous figures directly in aligned table
//   columns on every row with colored variance chips for released events.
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
import { ActivityIndicator, FlatList, Platform, RefreshControl, ScrollView, Text, View } from 'react-native';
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
  formatCalendarUtcClock,
  getCurrentWeekDays,
  getDayRelativeTag,
  getEventsForTab,
  getTabEventCounts,
  isPureHolidayEvent,
  resolveDefaultWeekDateKey,
  resolveEventMetricDiff,
  toDateKey,
} from './eventHelpers';
import { CountryBadge, ImpactSignalBars } from './subComponents';
import { makeEconomicCalendarStyles, type EconomicCalendarStyles } from './styles';
import { useNextFrameValue } from '../../../hooks/useNextFrameValue';
import { useDeferredActiveFlag } from '../../../hooks/useDeferredActiveFlag';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { useTranslation } from '../../../i18n/useTranslation';
import { runImmediateAction } from '../../../utils/actionLatency';
import {
  EconomicEventFiltersSheet,
  type EconomicEventFiltersSheetHandle,
} from './EconomicEventFiltersSheet';
import { useIosScrollPauseHandlers } from '../../../utils/iosScrollPauseState';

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

  // Filter selections (date tab, impact levels, currency chip).
  const [activeTab, setActiveTab] = useState('Today');
  const [selectedImpacts, setSelectedImpacts] = useState<Set<ImpactLevel>>(new Set(['high', 'medium', 'low', 'holiday']));
  const [selectedCurrency, setSelectedCurrency] = useState('All');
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
  const prewarmCompletedRef = useRef(false);
  const loadRequestSeqRef = useRef(0);
  const refreshRef = useRef<(forceRefresh?: boolean) => void>(() => { });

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

  // Defer mounting the hidden Event Filters bottom sheet until after the push transition
  // settles (or immediately if the user taps the filter button mid-slide).
  const [filterSheetRequested, setFilterSheetRequested] = useState(false);
  const pendingOpenFiltersRef = useRef(false);
  const mountEventFiltersSheet = isScreenFocused || filterSheetRequested;

  useEffect(() => {
    if (!mountEventFiltersSheet || !pendingOpenFiltersRef.current) {
      return undefined;
    }
    pendingOpenFiltersRef.current = false;
    const rafId = requestAnimationFrame(() => {
      eventFiltersSheetRef.current?.open();
    });
    return () => cancelAnimationFrame(rafId);
  }, [mountEventFiltersSheet]);

  // Imperatively opens the Event Filters bottom sheet without re-rendering the event list.
  const openEventFilters = useCallback(() => {
    runImmediateAction('economicCalendar.filters.open', () => {
      if (eventFiltersSheetRef.current) {
        eventFiltersSheetRef.current.open();
        return;
      }
      pendingOpenFiltersRef.current = true;
      setFilterSheetRequested(true);
    });
  }, []);

  // Selected UTC day inside the "This Week" 7-day selector strip (defaults to today).
  const [selectedWeekDateKey, setSelectedWeekDateKey] = useState<string>(() => toDateKey(new Date()));

  // Retained FlatList ref declared early so tab and filter changes always reset
  // to the top of the new day section (preventing Tomorrow from opening half-scrolled).
  const eventListRef = useRef<FlatList<CalendarListItem>>(null);

  // Track whether the user explicitly chose a date tab so an empty "Today"
  // (e.g. weekends or quiet days) can cleanly auto-show "This Week" once live
  // events arrive without fighting manual tab selection.
  const userSelectedTabRef = useRef(false);
  const weekDaysRef = useRef<ReturnType<typeof getCurrentWeekDays>>([]);
  const weekDayHasEventsRef = useRef<Set<string>>(new Set());
  const handleSelectDateTab = useCallback((tab: string) => {
    userSelectedTabRef.current = true;
    if (tab === 'This Week') {
      const todayKey = toDateKey(new Date());
      setSelectedWeekDateKey(
        resolveDefaultWeekDateKey(weekDaysRef.current, weekDayHasEventsRef.current, todayKey),
      );
    }
    setActiveTab(tab);
    eventListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  const handleSelectWeekDay = useCallback((dateKey: string) => {
    setSelectedWeekDateKey(dateKey);
    eventListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  // Reloads this broker's live calendar when the active broker session, the
  // public guest broker context, or the loopback TCP bridge target changes
  // while the screen stays mounted.
  useEffect(() => {
    const handleBrokerContextChange = (allowReload: boolean, forceReload = false) => {
      loadRequestSeqRef.current += 1;
      const nextInitial = getInitialEconomicCalendarData();
      userSelectedTabRef.current = false;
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
    eventListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  /**
   * Opens the sidebar navigation drawer.
   */
  const handleOpenMenu = useCallback(() => { openSidebarDrawerImmediately(); scheduleAfterSidebarOpenVisual(hideActionSheet); }, [hideActionSheet]);

  // All 7 days (Mon–Sun) of the current UTC week for the interactive "This Week" strip.
  const weekDays = useMemo(() => getCurrentWeekDays(), [activeTab, dataEvents.length]);
  weekDaysRef.current = weekDays;

  // Filtered event counts per UTC day across the week so the 7-day strip marks active days with a dot.
  const weekDayHasEvents = useMemo(() => {
    const rawWeek = getEventsForTab('This Week', dataEvents);
    const activeDates = new Set<string>();
    for (const section of rawWeek) {
      for (const e of section.events) {
        if (!selectedImpacts.has(e.impact)) continue;
        if (selectedCurrency !== 'All' && e.currency !== selectedCurrency) continue;
        activeDates.add(section.dateKey);
        break;
      }
    }
    return activeDates;
  }, [dataEvents, selectedCurrency, selectedImpacts]);
  weekDayHasEventsRef.current = weekDayHasEvents;

  // Group events by date tab (and selected weekday inside "This Week") and filter by impact & currency.
  const sections = useMemo(() => {
    const raw = getEventsForTab(activeTab, dataEvents);

    return raw
      .filter((section) => activeTab !== 'This Week' || section.dateKey === selectedWeekDateKey)
      .map((section) => ({
        ...section,
        events: section.events.filter((e) => {
          if (!selectedImpacts.has(e.impact)) return false;
          if (selectedCurrency !== 'All' && e.currency !== selectedCurrency) return false;
          return true;
        }),
      }))
      .filter((s) => s.events.length > 0);
  }, [activeTab, dataEvents, selectedCurrency, selectedImpacts, selectedWeekDateKey]);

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
      setSelectedWeekDateKey(
        resolveDefaultWeekDateKey(weekDays, weekDayHasEvents, toDateKey(new Date())),
      );
      setActiveTab('This Week');
    }
  }, [activeTab, dataEvents.length, tabCounts, weekDayHasEvents, weekDays]);

  // Compact UTC sync clock for the sticky header subtitle.
  const syncLabel = cachedAt ? formatCalendarUtcClock(cachedAt) : null;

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
    eventListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  // Only show explicit HIGH / MEDIUM / LOW text labels on rows when the user has
  // narrowed impact levels in the Filter sheet.
  const impactFilterActive = !(
    selectedImpacts.has('high')
    && selectedImpacts.has('medium')
    && selectedImpacts.has('low')
  );

  const handleSelectCurrency = useCallback((currency: string) => {
    setSelectedCurrency(currency);
    eventListRef.current?.scrollToOffset({ offset: 0, animated: false });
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

  // Pin each day section header (+ its FORECAST | PREVIOUS column strip) to the
  // top while scrolling so right-aligned numbers never lose their column labels.
  const dayHeaderIndices = useMemo<number[] | undefined>(() => {
    if (calendarListItems.length === 0) return undefined;
    const indices: number[] = [];
    for (let i = 0; i < calendarListItems.length; i += 1) {
      if (calendarListItems[i].type === 'day-header') indices.push(i);
    }
    return indices.length > 0 ? indices : undefined;
  }, [calendarListItems]);

  // Pause background live-quote commits while scrolling Economic Calendar on iOS.
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  // A retained list keeps its scroll offset; each visit starts from the top,
  // which is also where the retained first screenful lives.
  useEffect(() => {
    if (!isScreenFocused) {
      eventListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [isScreenFocused]);

  const safeLeft = insets.left ?? 0;
  const safeRight = insets.right ?? 0;

  const listContentContainerStyle = useMemo(
    () => [
      styles.content,
      {
        paddingLeft: safeLeft,
        paddingRight: safeRight,
        paddingBottom: Platform.OS === 'ios' ? Math.max(36, insets.bottom + 24) : 36,
      },
    ],
    [insets.bottom, safeLeft, safeRight, styles.content],
  );

  const filtersNarrowed = selectedCurrency !== 'All' || selectedImpacts.size < 4;

  const listEmptyComponent = useMemo(() => {
    if (loading && dataEvents.length === 0) {
      return (
        <View accessibilityLiveRegion="polite">
          <View style={styles.skeletonGroup}>
            {[0, 1, 2, 3, 4].map((index) => (
              <View key={index} style={[styles.skeletonRow, index < 4 && styles.skeletonRowBorder]}>
                <View style={styles.skeletonMetaRow}>
                  <View style={[styles.skeletonBlock, { width: 38, height: 12 }]} />
                  <View style={[styles.skeletonBlock, { width: 26, height: 16 }]} />
                  <View style={[styles.skeletonBlock, { width: 30, height: 12 }]} />
                </View>
                <View style={[styles.skeletonBlock, { width: index % 2 === 0 ? '78%' : '62%', height: 14 }]} />
                <View style={styles.skeletonMetricsRow}>
                  <View style={[styles.skeletonBlock, { width: 72, height: 12 }]} />
                  <View style={[styles.skeletonBlock, { width: 72, height: 12 }]} />
                </View>
              </View>
            ))}
          </View>
          <View style={styles.loadingRow}>
            <ActivityIndicator color={isDark ? T.accent : T.trading.buy.primary} />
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
            <Ionicons name="cloud-offline-outline" size={28} color={T.trading.loss} />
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

    const showWeekSwitch = !filtersNarrowed && (activeTab === 'Today' || activeTab === 'Tomorrow');
    const selectedWeekDayInfo = activeTab === 'This Week'
      ? weekDays.find((d) => d.dateKey === selectedWeekDateKey)
      : undefined;

    return (
      <View style={styles.emptyState}>
        <View style={styles.emptyIcon}>
          <Ionicons name="calendar-outline" size={28} color={T.textMuted} />
        </View>
        <Text style={styles.emptyTitle}>
          {selectedWeekDayInfo && !filtersNarrowed
            ? `${t('No events')} · ${selectedWeekDayInfo.fullDate}`
            : t('No events found')}
        </Text>
        <Text style={styles.emptySub}>
          {selectedWeekDayInfo && !filtersNarrowed
            ? t('Select another day above or check back later')
            : t('Try adjusting your filters or date range')}
        </Text>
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
  }, [T.accent, T.textMuted, T.trading.buy.primary, T.trading.loss, activeTab, dataEvents.length, fetchError, fetchErrorKind, filtersNarrowed, handleResetFilters, handleRetryRefresh, handleViewThisWeek, isDark, loading, selectedWeekDateKey, styles, t, weekDays]);

  const listRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={isPullRefreshing && loading}
        onRefresh={handlePullRefresh}
        tintColor={isDark ? T.accent : T.trading.buy.primary}
        colors={[isDark ? T.accent : T.trading.buy.primary]}
      />
    ),
    [T.accent, T.trading.buy.primary, handlePullRefresh, isDark, isPullRefreshing, loading],
  );

  const renderCalendarItem = useCallback(({ item }: { item: CalendarListItem }) => {
    if (item.type === 'day-header') {
      const { section } = item;
      const relativeTag = getDayRelativeTag(section.dateKey);
      return (
        <View style={styles.dayHeaderWrap}>
          <View style={styles.dayHeader}>
            <View style={styles.dayHeaderLeft}>
              <Text style={styles.dayHeaderTitle}>{section.date}</Text>
              {relativeTag ? (
                <>
                  <Text style={styles.dayRelativeDot}>·</Text>
                  <Text style={styles.dayRelativeText}>{relativeTag}</Text>
                </>
              ) : null}
            </View>
            <Text style={styles.dayHeaderCount}>{section.totalEvents} {t('events')}</Text>
          </View>
          <View style={styles.tableColHeaderRow}>
            <Text style={styles.tableColHeaderLeft} numberOfLines={1}>{t('Event')}</Text>
            <Text style={styles.tableColHeaderNum} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
              {t('Actual')}
            </Text>
            <Text style={styles.tableColHeaderNum} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
              {t('Forecast')}
            </Text>
            <Text style={styles.tableColHeaderNum} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
              {t('Previous')}
            </Text>
          </View>
        </View>
      );
    }

    return (
      <EconomicEventRow
        event={item.event}
        isFirst={item.isFirst}
        isLast={item.isLast}
        showImpactLabel={impactFilterActive}
        styles={styles}
        T={T}
        isDark={isDark}
        t={t}
      />
    );
  }, [T, impactFilterActive, isDark, styles, t]);

  return (
    <Screen noBottomInset={Platform.OS === 'ios'} style={styles.screen}>
      {/* Sticky executive top chrome: clean header, underline date tabs, and currency rail */}
      <View style={[styles.topChrome, { paddingTop: insets.top, paddingLeft: safeLeft, paddingRight: safeRight }]}>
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
            <Text style={styles.headerTitle} numberOfLines={1}>{t('Economic Calendar')}</Text>
            <View style={styles.headerSubRow}>
              {syncLabel ? <View style={styles.headerSyncDot} /> : null}
              <Text style={styles.headerSubText} numberOfLines={1}>
                {syncLabel ? `${t('Updated')} ${syncLabel}` : 'UTC'}
              </Text>
            </View>
          </View>
          <View style={styles.headerSideRight}>
            <Pressable
              style={[styles.headerIconBtn, selectedImpacts.size < 4 && styles.headerIconBtnActive]}
              onPress={openEventFilters}
              activateOnPressIn
              activateOnTouchStart
              latencyLabel="economicCalendar.filters.open"
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={t('Event Filters')}
            >
              <Ionicons
                name="options-outline"
                size={19}
                color={selectedImpacts.size < 4 ? (isDark ? T.accent : T.trading.buy.primary) : (isDark ? T.textSub : '#334155')}
              />
              {selectedImpacts.size < 4 ? (
                <View style={styles.filterBtnBadge}>
                  <Text style={styles.filterBtnBadgeText}>{4 - selectedImpacts.size}</Text>
                </View>
              ) : null}
            </Pressable>
            <Pressable
              style={[styles.headerIconBtn, loading && styles.refreshBtnDisabled]}
              onPress={handleRetryRefresh}
              disabled={loading}
              latencyLabel="economicCalendar.refresh"
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={t('Refresh')}
              accessibilityState={{ disabled: loading }}
            >
              {loading ? (
                <ActivityIndicator size="small" color={isDark ? T.accent : T.trading.buy.primary} />
              ) : (
                <Ionicons name="refresh-outline" size={19} color={isDark ? T.textSub : '#334155'} />
              )}
            </Pressable>
          </View>
        </View>

        {/* Clean full-width editorial underline date tabs (Today · Tomorrow · This Week — no count badges) */}
        <View style={styles.tabBar}>
          {DATE_TABS.map((tab) => {
            const isActive = activeTab === tab;
            return (
              <Pressable
                key={tab}
                style={[styles.tabBtn, isActive && styles.tabBtnActive]}
                onPress={() => handleSelectDateTab(tab)}
                unstable_pressDelay={0}
              >
                <View style={styles.tabBtnInner}>
                  <Text style={[styles.tabText, isActive && styles.tabTextActive]}>{t(tab)}</Text>
                </View>
                {isActive ? <View style={styles.tabActiveIndicator} /> : null}
              </Pressable>
            );
          })}
        </View>

        {/* Interactive 7-day (Mon–Sun) selector strip shown when "This Week" is active */}
        {activeTab === 'This Week' ? (
          <View style={styles.weekStrip}>
            {weekDays.map((day) => {
              const isSelected = day.dateKey === selectedWeekDateKey;
              const hasEvents = weekDayHasEvents.has(day.dateKey);
              return (
                <Pressable
                  key={day.dateKey}
                  style={[
                    styles.weekDayBtn,
                    !isSelected && day.isToday && styles.weekDayBtnToday,
                    isSelected && styles.weekDayBtnActive,
                  ]}
                  onPress={() => handleSelectWeekDay(day.dateKey)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={day.fullDate}
                >
                  <Text
                    style={[
                      styles.weekDayWeekday,
                      !isSelected && day.isToday && styles.weekDayWeekdayToday,
                      isSelected && styles.weekDayWeekdayActive,
                    ]}
                    numberOfLines={1}
                  >
                    {day.weekday}
                  </Text>
                  <Text
                    style={[
                      styles.weekDayNum,
                      !isSelected && !hasEvents && !day.isToday && styles.weekDayNumMuted,
                      !isSelected && day.isToday && styles.weekDayNumToday,
                      isSelected && styles.weekDayNumActive,
                    ]}
                    numberOfLines={1}
                  >
                    {day.dayNum}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* Clean horizontal currency rail (High/Medium/Low impact filters live inside the Filter sheet) */}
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
          {filtersNarrowed ? (
            <>
              <Pressable
                style={styles.railResetBtn}
                onPress={handleResetFilters}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={t('Reset All Filters')}
              >
                <Text style={styles.railResetText}>{t('Reset')}</Text>
              </Pressable>
              <View style={styles.railDivider} />
            </>
          ) : null}
          {CURRENCY_FILTERS.map((cur) => {
            const isActive = selectedCurrency === cur;
            return (
              <Pressable key={cur} style={[styles.chipBtn, isActive && styles.chipBtnActive]} onPress={() => handleSelectCurrency(cur)} unstable_pressDelay={0}>
                <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
                  {cur === 'All' ? t('All') : cur}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {routeBodyReady ? <>
        {/* Sleek non-blocking cached-data notice strip (outside FlatList so stickyHeaderIndices map 1:1) */}
        {fetchError && dataEvents.length > 0 ? (
          <View
            style={[
              styles.warnBanner,
              { paddingLeft: 16 + safeLeft, paddingRight: 16 + safeRight },
            ]}
            accessibilityLiveRegion="polite"
          >
            <Ionicons name="alert-circle-outline" size={15} color={isDark ? '#FBBF24' : '#D97706'} />
            <View style={styles.warnTextWrap}>
              <Text style={styles.warnTitle} numberOfLines={1}>
                {t('Could not refresh events. Showing cached data.')}
              </Text>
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

        {/* Virtualized list of economic calendar controls, sticky day headers, and event rows */}
        <FlatList
          ref={eventListRef}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          style={styles.scroll}
          contentContainerStyle={listContentContainerStyle}
          showsVerticalScrollIndicator={false}
          data={calendarListItems}
          keyExtractor={calendarListItemKey}
          renderItem={renderCalendarItem}
          stickyHeaderIndices={dayHeaderIndices}
          ListEmptyComponent={listEmptyComponent}
          refreshControl={listRefreshControl}
          initialNumToRender={isScreenFocused ? 12 : 6}
          maxToRenderPerBatch={10}
          updateCellsBatchingPeriod={Platform.OS === 'ios' ? 50 : 16}
          windowSize={isScreenFocused ? 4 : 2}
          // Keep false on Android Fabric: transitioning data from [] -> populated
          // rows beneath a tall ListHeaderComponent can leave cards clipped out
          // of view when removeClippedSubviews is enabled.
          removeClippedSubviews={false}
          {...iosScrollPauseHandlers}
        />

        {/* Slide-up Event Filters bottom sheet (mounted once transition settles or on tap) */}
        {mountEventFiltersSheet ? (
          <EconomicEventFiltersSheet
            ref={eventFiltersSheetRef}
            selectedImpacts={selectedImpacts}
            onApply={applyEventFilters}
          />
        ) : null}
      </> : <View style={styles.scroll} />}
    </Screen>
  );
});

// Route wrapper that lets the native push transition settle before kicking off
// live HTTP refresh and full-list expansion (header + cached rows still paint on Frame 0).
const ECON_CALENDAR_FOCUS_TRANSITION_DELAY_MS = 260;

export function EconomicCalendarScreen() {
  const isScreenFocused = useIsFocused();
  const transitionReady = useDeferredActiveFlag(
    isScreenFocused,
    Platform.OS === 'ios' || Platform.OS === 'android' ? ECON_CALENDAR_FOCUS_TRANSITION_DELAY_MS : 0,
  );
  const deferredScreenFocused = useNextFrameValue(transitionReady);
  return <EconomicCalendarScreenInner isScreenFocused={deferredScreenFocused} />;
}

// Props accepted by each memoized EconomicEventRow.
type EconomicEventRowProps = {
  event: EconomicEvent;
  isFirst: boolean;

  /** Position in the full section, so a shortened hidden list keeps row styles stable. */
  isLast: boolean;

  /** Explicit HIGH / MEDIUM / LOW text appears only while an impact filter is active. */
  showImpactLabel: boolean;
  styles: EconomicCalendarStyles;
  T: ThemeColors;
  isDark: boolean;
  t: (key: string) => string;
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

// Custom React.memo comparator ensuring rows only re-render when visible fields change.
const areEventRowPropsEqual = (previous: EconomicEventRowProps, next: EconomicEventRowProps) => (
  previous.isFirst === next.isFirst
  && previous.isLast === next.isLast
  && previous.showImpactLabel === next.showImpactLabel
  && previous.styles === next.styles
  && previous.T === next.T
  && previous.isDark === next.isDark
  && previous.t === next.t
  && isSameDisplayedEvent(previous.event, next.event)
);

/**
 * One calendar event. Declared after the screen so the screen's data hooks
 * stay free of row-only imports; memoized so a retained list is not rebuilt
 * whenever the screen re-renders.
 */
const EconomicEventRow = React.memo(function EconomicEventRow({
  event,
  isLast,
  showImpactLabel,
  styles,
  T,
  isDark,
  t,
}: EconomicEventRowProps) {
  const hasActual = !!event.actual && event.actual !== '—';
  const hasForecast = !!event.forecast && event.forecast !== '—';
  const hasPrevious = !!event.previous && event.previous !== '—';
  const hasAnyMetrics = hasActual || hasForecast || hasPrevious;
  const isPureHoliday = isPureHolidayEvent(event);
  const showAllDay = event.isAllDay || event.impact === 'holiday' || !event.time;
  const forecastDiff = resolveEventMetricDiff(event, 'forecast', T.trading.profit, T.trading.loss);
  const actualHighlightColor = forecastDiff ? forecastDiff.color : (isDark ? T.text : '#0F172A');
  const lowSignalColor = isDark ? 'rgba(148,163,184,0.62)' : '#94A3B8';
  const holidayDotColor = isDark ? 'rgba(148,163,184,0.65)' : '#94A3B8';

  // Balanced institutional financial table row (zero tap-to-expand boxes):
  // Left: crisp 26×18 vector flag + 2-line Event Identity (Title on line 1; Time · CCY · Impact [+ delta] on line 2)
  // Right: laser-aligned 3-column tabular figures (`ACTUAL | FORECAST | PREVIOUS`) directly under the sticky header.
  return (
    <View style={styles.eventRowWrap}>
      <View style={[styles.eventRowInner, !isLast && styles.eventRowDivider]}>
        <View style={styles.flagWrap}>
          <CountryBadge country={event.country} isDark={isDark} />
        </View>

        <View style={styles.eventMainCol}>
          <Text
            style={[
              styles.eventTitle,
              (event.impact === 'high' || event.impact === 'medium') && styles.eventTitleStrong,
              event.impact === 'holiday' && styles.eventTitleHoliday,
            ]}
            numberOfLines={2}
          >
            {event.title}
          </Text>

          <View style={styles.eventSubRow}>
            {showAllDay ? (
              <Text style={styles.allDayText} numberOfLines={1}>{t('All Day')}</Text>
            ) : (
              <Text style={styles.timeText} numberOfLines={1}>{event.time}</Text>
            )}
            <Text style={styles.currencyCodeText} numberOfLines={1}>{event.currency}</Text>
            <View style={styles.impactGroup}>
              <ImpactSignalBars
                impact={event.impact}
                isDark={isDark}
                lowColor={lowSignalColor}
                holidayColor={holidayDotColor}
              />
              {showImpactLabel && event.impact === 'high' ? (
                <Text style={styles.impactLevelHigh} numberOfLines={1}>{t('High').toUpperCase()}</Text>
              ) : showImpactLabel && event.impact === 'medium' ? (
                <Text style={styles.impactLevelMedium} numberOfLines={1}>{t('Medium').toUpperCase()}</Text>
              ) : showImpactLabel && event.impact === 'low' ? (
                <Text style={styles.impactLevelLow} numberOfLines={1}>{t('Low').toUpperCase()}</Text>
              ) : null}
            </View>
            {event.period ? (
              <Text style={styles.periodInline} numberOfLines={1}>{event.period}</Text>
            ) : null}
            {!isPureHoliday && forecastDiff ? (
              <View style={[styles.statusChip, { backgroundColor: forecastDiff.color + '18' }]}>
                <Text style={[styles.statusChipText, { color: forecastDiff.color }]}>
                  {forecastDiff.symbol === '=' ? forecastDiff.text : `${forecastDiff.text} ${forecastDiff.symbol}`}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {isPureHoliday ? (
          <Text style={styles.holidayLabel}>{t('Holiday')}</Text>
        ) : hasAnyMetrics ? (
          <View style={styles.rowMetricsCols}>
            <View style={styles.rowMetricCell}>
              {hasActual ? (
                <Text
                  style={[styles.metricValueActual, { color: actualHighlightColor }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  {event.actual}
                </Text>
              ) : (
                <Text style={styles.metricValueDash}>—</Text>
              )}
            </View>
            <View style={styles.rowMetricCell}>
              {hasForecast ? (
                <Text style={styles.metricValueForecast} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {event.forecast}
                </Text>
              ) : (
                <Text style={styles.metricValueDash}>—</Text>
              )}
            </View>
            <View style={styles.rowMetricCell}>
              {hasPrevious ? (
                <Text style={styles.metricValuePrevious} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78}>
                  {event.previous}
                </Text>
              ) : (
                <Text style={styles.metricValueDash}>—</Text>
              )}
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}, areEventRowPropsEqual);
