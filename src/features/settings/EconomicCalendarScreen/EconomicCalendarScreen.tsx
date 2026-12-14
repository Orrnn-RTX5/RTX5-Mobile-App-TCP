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

  // Compact UTC sync clock for the sticky header subtitle.
  const syncLabel = cachedAt ? formatCalendarUtcClock(cachedAt) : null;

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

  const isHighOnlyActive = selectedImpacts.size === 1 && selectedImpacts.has('high');
  const handleToggleHighOnly = useCallback(() => {
    React.startTransition(() => {
      setSelectedImpacts((current) => (
        current.size === 1 && current.has('high')
          ? new Set(['high', 'medium', 'low', 'holiday'])
          : new Set(['high'])
      ));
    });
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
        paddingBottom: Platform.OS === 'ios' ? Math.max(36, insets.bottom + 24) : 36,
      },
    ],
    [insets.bottom, styles.content],
  );

  const filtersNarrowed = selectedCurrency !== 'All' || selectedImpacts.size < 4;

  const listHeaderComponent = useMemo(() => (
    <>
      {/* Compact institutional macro telemetry strip with 1-tap High Only & Reset */}
      {visibleSummary.total > 0 || filtersNarrowed ? (
        <View style={styles.summaryBar}>
          <View style={styles.summaryMetricsRow}>
            <View style={styles.summaryItem}>
              <View style={[styles.summaryDot, { backgroundColor: T.trading.loss }]} />
              <Text style={styles.summaryCount}>{visibleSummary.high}</Text>
              <Text style={styles.summaryLabel}>{t('High')}</Text>
            </View>
            <View style={styles.summaryItem}>
              <View style={[styles.summaryDot, { backgroundColor: '#F59E0B' }]} />
              <Text style={styles.summaryCount}>{visibleSummary.medium}</Text>
              <Text style={styles.summaryLabel}>{t('Medium')}</Text>
            </View>
            <View style={styles.summaryDivider} />
            <View style={styles.summaryItem}>
              <Text style={styles.summaryCount}>{visibleSummary.released}/{visibleSummary.total}</Text>
              <Text style={styles.summaryLabel}>{t('Released')}</Text>
            </View>
          </View>
          <View style={styles.summaryActionsRow}>
            <Pressable
              style={[styles.highOnlyChip, isHighOnlyActive && styles.highOnlyChipActive]}
              onPress={handleToggleHighOnly}
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityState={{ selected: isHighOnlyActive }}
              accessibilityLabel={t('High')}
            >
              <View style={styles.highOnlyChipDot} />
              <Text style={[styles.highOnlyChipText, isHighOnlyActive && styles.highOnlyChipTextActive]}>
                {t('High')}
              </Text>
            </Pressable>
            {filtersNarrowed ? (
              <Pressable
                style={styles.activeFilterClearBtn}
                onPress={handleResetFilters}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={t('Reset All Filters')}
              >
                <Text style={styles.activeFilterClearText}>{t('Reset')}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Non-blocking warning banner when refresh failed but cached events are still available */}
      {fetchError && dataEvents.length > 0 ? (
        <View style={styles.warnBanner} accessibilityLiveRegion="polite">
          <View style={styles.warnIconWrap}>
            <Ionicons name="warning-outline" size={16} color={isDark ? '#FCD34D' : '#D97706'} />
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
    dataEvents.length,
    fetchError,
    filtersNarrowed,
    handleResetFilters,
    handleRetryRefresh,
    handleToggleHighOnly,
    isDark,
    isHighOnlyActive,
    styles,
    syncLabel,
    T.trading.loss,
    t,
    visibleSummary,
  ]);

  const listEmptyComponent = useMemo(() => {
    if (loading && dataEvents.length === 0) {
      return (
        <View accessibilityLiveRegion="polite">
          <View style={styles.skeletonGroup}>
            {[0, 1, 2, 3].map((index) => (
              <View key={index} style={[styles.skeletonRow, index < 3 && styles.skeletonRowBorder]}>
                <View style={styles.skeletonMetaRow}>
                  <View style={[styles.skeletonBlock, { width: 38 }]} />
                  <View style={[styles.skeletonBlock, { width: 26, height: 16 }]} />
                  <View style={[styles.skeletonBlock, { width: 32 }]} />
                  <View style={{ flex: 1 }} />
                  <View style={[styles.skeletonBlock, { width: 52, height: 16 }]} />
                </View>
                <View style={[styles.skeletonBlock, { width: index % 2 === 0 ? '82%' : '68%', height: 14 }]} />
                <View style={styles.skeletonMetricsRow}>
                  <View style={[styles.skeletonBlock, { width: 54, height: 22 }]} />
                  <View style={[styles.skeletonBlock, { width: 54, height: 22 }]} />
                  <View style={[styles.skeletonBlock, { width: 54, height: 22 }]} />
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

    return (
      <View style={styles.emptyState}>
        <View style={styles.emptyIcon}>
          <Ionicons name="calendar-outline" size={28} color={T.textMuted} />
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
  }, [T.accent, T.textMuted, T.trading.buy.primary, T.trading.loss, activeTab, dataEvents.length, fetchError, fetchErrorKind, filtersNarrowed, handleResetFilters, handleRetryRefresh, handleViewThisWeek, isDark, loading, styles, t]);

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
        <View style={styles.dayHeader}>
          <View style={styles.dayHeaderLeft}>
            <Text style={styles.dayHeaderTitle}>{section.date}</Text>
            {relativeTag ? (
              <View style={styles.dayRelativePill}>
                <Text style={styles.dayRelativeText}>{relativeTag}</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.dayHeaderCount}>{section.totalEvents} {t('events')}</Text>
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
      {/* Sticky executive top chrome: clean header, underline date tabs, and currency rail */}
      <View style={[styles.topChrome, { paddingTop: insets.top }]}>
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
                {syncLabel ? `UTC · ${t('Updated')} ${syncLabel}` : 'UTC'}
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
                color={selectedImpacts.size < 4 ? (isDark ? T.accent : T.trading.buy.primary) : T.textSub}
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
                <Ionicons name="refresh-outline" size={19} color={T.textSub} />
              )}
            </Pressable>
          </View>
        </View>

        {/* RTX5 native recessed segmented date pill control (Today · Tomorrow · This Week) */}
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
                  {dataEvents.length > 0 ? (
                    <View style={[styles.tabCountPill, isActive && styles.tabCountPillActive]}>
                      <Text style={[styles.tabCount, isActive && styles.tabCountActive]}>{tabCounts[tab] ?? 0}</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>

        {/* Pinned slim horizontal currency chip rail */}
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
              <Pressable key={cur} style={[styles.chipBtn, isActive && styles.chipBtnActive]} onPress={() => setSelectedCurrency(cur)} unstable_pressDelay={0}>
                <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
                  {cur === 'All' ? t('All') : cur}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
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
  const forecastDiff = resolveEventMetricDiff(event, 'forecast', T.trading.profit, T.trading.loss);
  const previousDiff = resolveEventMetricDiff(event, 'previous', T.trading.profit, T.trading.loss);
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

  // Expanded institutional analysis panel: clean elevated neutral card (no left rail),
  // prominent UTC timestamp, pulsing severity pill, 3-column comparison matrix with
  // variance badges, globe/source footer, and recent releases history table.
  if (expanded && !isPureHoliday) {
    const actualHighlightColor = forecastDiff ? forecastDiff.color : T.text;
    const impactAccentColor =
      event.impact === 'high'
        ? T.trading.loss
        : event.impact === 'low'
          ? (isDark ? T.accent : T.trading.buy.primary)
          : event.impact === 'holiday'
            ? T.textSub
            : config.color;
    return (
      <Pressable
        style={[
          styles.eventCard,
          styles.eventCardExpanded,
          {
            marginTop: isFirst ? 0 : 8,
            marginBottom: isLast ? 8 : 8,
          },
        ]}
        onPress={onCollapse}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        <View style={styles.expandedCardInner}>
          <View style={styles.expandedHeaderRow}>
            {showExpandedAllDay ? (
              <Text style={styles.allDayTextBadge}>{t('All Day').toUpperCase()}</Text>
            ) : (
              <Text style={styles.expandedTime}>
                {event.time} <Text style={styles.expandedTimeSuffix}>UTC</Text>
              </Text>
            )}
            <View style={styles.metaSep} />
            <CountryBadge country={event.country} isDark={isDark} />
            <Text style={styles.currencyCodeText}>{event.currency}</Text>
            {event.period ? (
              <Text style={styles.periodText}>· {event.period}</Text>
            ) : null}
            <View style={styles.metaSpacer} />
            <View style={[styles.impactBadge, { backgroundColor: impactAccentColor + '18' }]}>
              <PulseDot color={impactAccentColor} size={4.5} active={pulseActive} />
              <Text style={[styles.impactBadgeText, { color: impactAccentColor }]}>{t(config.label).toUpperCase()}</Text>
            </View>
            <Ionicons name="chevron-up" size={15} color={T.textMuted} />
          </View>

          <Text style={styles.expandedTitle}>{event.title}</Text>

          <View style={styles.valuesGrid}>
            <View style={[styles.valueCell, styles.valueCellBorder]}>
              <Text style={styles.valueCellLabel}>{t('Actual').toUpperCase()}</Text>
              <Text style={[styles.valueCellData, { color: hasActual ? actualHighlightColor : T.textDimmed }]}>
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
            <View style={styles.expandedMetaLeft}>
              <Ionicons name="globe-outline" size={13} color={T.textMuted} />
              <Text style={styles.expandedMetaText} numberOfLines={1}>{event.country}</Text>
              {event.source ? (
                <View style={styles.sourcePill}>
                  <Text style={styles.sourcePillText}>{event.source.toUpperCase()}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.statusTextBadge, { color: hasActual ? T.trading.profit : T.textMuted }]}>
              {hasActual ? t('Released') : t('Scheduled')}
            </Text>
          </View>

          {historyEvents.length > 0 ? (
            <View style={styles.historyBox}>
              <View style={styles.historyHeaderRow}>
                <Text style={styles.historyTitle}>{t('Recent Releases')}</Text>
                <Text style={styles.historyCountText}>{historyEvents.length}</Text>
              </View>
              <View style={styles.historyTableHeader}>
                <Text style={[styles.historyCellDate, styles.historyHeaderCell]}>{t('Date').toUpperCase()}</Text>
                <Text style={[styles.historyCellVal, styles.historyHeaderCell]}>{t('Actual').toUpperCase()}</Text>
                <Text style={[styles.historyCellVal, styles.historyHeaderCell]}>{t('Forecast').toUpperCase()}</Text>
                <Text style={[styles.historyCellVal, styles.historyHeaderCell]}>{t('Previous').toUpperCase()}</Text>
              </View>
              {(showAllHistory ? historyEvents : historyEvents.slice(0, 5)).map((historyEvent, historyIndex) => {
                const historyDiff = resolveEventMetricDiff(historyEvent, 'forecast', T.trading.profit, T.trading.loss);
                return (
                  <View
                    key={historyEvent.id ? `${historyEvent.id}-${historyIndex}` : `history-${historyIndex}`}
                    style={styles.historyRow}
                  >
                    <Text style={styles.historyCellDate}>{formatHistoryReleaseDate(historyEvent) || '—'}</Text>
                    <Text style={[styles.historyCellVal, historyDiff ? { color: historyDiff.color } : null]}>
                      {historyEvent.actual || '—'}
                    </Text>
                    <Text style={[styles.historyCellVal, styles.historyCellMuted]}>{historyEvent.forecast || '—'}</Text>
                    <Text style={[styles.historyCellVal, styles.historyCellMuted]}>{historyEvent.previous || '—'}</Text>
                  </View>
                );
              })}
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

  const actualHighlightColor = forecastDiff ? forecastDiff.color : T.text;
  const hasForecast = !!event.forecast && event.forecast !== '—';
  const hasPrevious = !!event.previous && event.previous !== '—';
  const lowSignalColor = isDark ? 'rgba(148,163,184,0.68)' : '#94A3B8';
  const holidayDotColor = isDark ? 'rgba(148,163,184,0.60)' : '#94A3B8';

  // Pure uninterrupted RTX5 institutional event card (NO left colored stripe/arc):
  // Line 1: Time pill · Neutral country tag + Currency · 3-bar volatility meter (+ HIGH tag) ... Surprise/Status + Chevron
  // Line 2: Clean bold event headline + optional period suffix
  // Line 3: Recessed 3-column financial ledger bar (ACTUAL | FORECAST | PREVIOUS)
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
      <View style={styles.eventRowInner}>
        <View style={styles.eventMetaRow}>
          <View style={styles.timeBadge}>
            {showAllDay ? (
              <Text style={styles.allDayTextBadge}>{t('All Day').toUpperCase()}</Text>
            ) : (
              <Text style={styles.timeText}>{event.time}</Text>
            )}
          </View>
          <CountryBadge country={event.country} isDark={isDark} />
          <Text style={styles.currencyCodeText}>{event.currency}</Text>
          <ImpactSignalBars
            impact={event.impact}
            isDark={isDark}
            lowColor={lowSignalColor}
            holidayColor={holidayDotColor}
          />
          {event.impact === 'high' ? (
            <View style={styles.highImpactPill}>
              <Text style={styles.highImpactPillText}>{t('High').toUpperCase()}</Text>
            </View>
          ) : null}
          <View style={styles.metaSpacer} />
          {isPureHoliday ? (
            <View style={styles.holidayChip}>
              <Text style={styles.holidayChipText}>{t('Holiday')}</Text>
            </View>
          ) : forecastDiff ? (
            <View style={[styles.statusChip, { backgroundColor: forecastDiff.color + '18' }]}>
              <Text style={[styles.statusChipText, { color: forecastDiff.color }]}>
                {forecastDiff.symbol === '=' ? forecastDiff.text : `${forecastDiff.text} ${forecastDiff.symbol}`}
              </Text>
            </View>
          ) : hasActual ? (
            <View style={styles.statusChipReleased}>
              <Text style={styles.statusChipReleasedText}>{t('Released')}</Text>
            </View>
          ) : (
            <Text style={styles.upcomingLabel}>{t('Upcoming')}</Text>
          )}
          {!isPureHoliday ? (
            <Ionicons name="chevron-down" size={14} color={T.textDimmed} />
          ) : null}
        </View>

        <View style={styles.eventTitleRow}>
          <Text style={[styles.eventTitle, event.impact === 'holiday' && styles.eventTitleHoliday]} numberOfLines={2}>
            {event.title}
            {event.period ? <Text style={styles.periodInline}>  · {event.period}</Text> : null}
          </Text>
        </View>

        {!isPureHoliday ? (
          <View style={styles.metricsGrid}>
            <View style={[styles.metricCol, styles.metricColBorder]}>
              <Text style={styles.metricLabel}>{t('Actual').toUpperCase()}</Text>
              <Text style={[styles.metricValue, hasActual ? [styles.metricValueActual, { color: actualHighlightColor }] : styles.metricValueEmpty]}>
                {hasActual ? event.actual : '—'}
              </Text>
            </View>
            <View style={[styles.metricCol, styles.metricColBorder]}>
              <Text style={styles.metricLabel}>{t('Forecast').toUpperCase()}</Text>
              <Text style={[styles.metricValue, !hasForecast && styles.metricValueEmpty]}>
                {hasForecast ? event.forecast : '—'}
              </Text>
            </View>
            <View style={styles.metricCol}>
              <Text style={styles.metricLabel}>{t('Previous').toUpperCase()}</Text>
              <Text style={[styles.metricValue, !hasPrevious && styles.metricValueEmpty]}>
                {hasPrevious ? event.previous : '—'}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}, areEventRowPropsEqual);
