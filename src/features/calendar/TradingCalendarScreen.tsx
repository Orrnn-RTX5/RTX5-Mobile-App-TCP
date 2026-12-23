// =============================================================================
// FILE: src/features/calendar/TradingCalendarScreen.tsx
//
// Production backend-driven Calendar screen wired to the active broker's live
// Economic Calendar API (`src/api/economicCalendar.ts`):
//   - 100% live backend data across ALL modes (Single Day, Date Range,
//     Multi-Date) via `GET /api/v1/calendar?from=...&to=...`
//   - Live prior-release event history via `GET /api/v1/calendar/{id}/history`
//     when tapping any event row that carries a backend ID
//   - Zero hardcoded/mock/synthetic events, zero artificial frontend date caps,
//     and automatic cross-broker cache invalidation on session / public-broker /
//     TCP-bridge switches
//   - Supports Light & Dark theming, configurable Sunday/Monday week start,
//     collapsible Week Strip, VoiceOver/TalkBack, and cross-platform Safe Area
// =============================================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { FastPressable } from '../../ui/components/FastPressable';
import { Calendar, ConflictResolutionModal, EventFormModal, type EventFormSubmitPayload } from '../../ui/components/Calendar';
import {
  useCalendarsQuery,
  useCreateEventMutation,
  useDeleteEventMutation,
  useUpdateEventMutation,
} from '../../hooks/useCalendarApi';
import { CalendarApiError } from '../../services/calendarApi';
import type { CalendarEventEntity, RecurrenceEditScope } from '../../types/calendar';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import { safeRouterBack } from '../../utils/navigation';
import {
  fetchEconomicCalendarData,
  fetchEconomicEventHistory,
  resolveActiveCalendarEndpointContext,
  type EconomicEvent,
} from '../../api/economicCalendar';
import { subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import { subscribeTcpBrokerSwitch } from '../../state/tcpBrokerSwitchEvents';
import type { CalendarFetchWindow } from '../../hooks/useCalendar';
import {
  getTodayIsoDate,
  timestampToIsoDate,
  type CalendarDateRange,
  type CalendarSelectionMode,
  type IsoDateString,
  type WeekStartDay,
} from '../../utils/calendarDate';
import {
  formatSelectionSummary,
  mapEconomicEventsToCalendarEvents,
  type TradingCalendarEvent,
} from './calendarEventMapper';
import { makeTradingCalendarScreenStyles } from './styles';

type CalendarModeTab = 'events' | 'range' | 'multiple';

const TAB_CONFIG: ReadonlyArray<{
  readonly id: CalendarModeTab;
  readonly label: string;
  readonly mode: CalendarSelectionMode;
}> = [
  { id: 'events', label: 'Events', mode: 'single' },
  { id: 'range', label: 'Date Range', mode: 'range' },
  { id: 'multiple', label: 'Multi-Date', mode: 'multiple' },
];

const EMPTY_RANGE: CalendarDateRange = { startDate: null, endDate: null };

function readCurrentCalendarScopeKey(): string {
  const ctx = resolveActiveCalendarEndpointContext();
  if (!ctx) return 'unavailable';
  return `${ctx.scopeKey}|${ctx.apiRootBaseUrl}`;
}

export const TradingCalendarScreen = memo(function TradingCalendarScreen() {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, language } = useTranslation();
  const styles = useMemo(() => makeTradingCalendarScreenStyles(T, isDark), [T, isDark]);

  const locale = language || 'en-US';
  const todayUtc = useMemo(() => getTodayIsoDate('utc'), []);

  // Track live broker endpoint context so switching brokers immediately clears
  // cached months in `useCalendar` and loads fresh data from the new backend.
  const [calendarScopeKey, setCalendarScopeKey] = useState<string>(readCurrentCalendarScopeKey);
  useEffect(() => {
    const syncScope = () => {
      const nextScope = readCurrentCalendarScopeKey();
      setCalendarScopeKey((prev) => (prev === nextScope ? prev : nextScope));
      setInspectedEvent(null);
    };
    const unsubSession = subscribeActiveBrokerSession(syncScope);
    const unsubPublic = subscribePublicBrokerContext(syncScope);
    const unsubTcp = subscribeTcpBrokerSwitch(syncScope);
    return () => {
      unsubSession();
      unsubPublic();
      unsubTcp();
    };
  }, []);

  const [activeTab, setActiveTab] = useState<CalendarModeTab>('events');
  const [weekStartsOn, setWeekStartsOn] = useState<WeekStartDay>(1);
  const [selectedDate, setSelectedDate] = useState<IsoDateString | null>(todayUtc);
  const [selectedRange, setSelectedRange] = useState<CalendarDateRange>(EMPTY_RANGE);
  const [selectedDates, setSelectedDates] = useState<readonly IsoDateString[]>([todayUtc]);
  const [inspectedEvent, setInspectedEvent] = useState<TradingCalendarEvent | null>(null);

  // Event CRUD modal + 409 Conflict resolution state (wired to authenticated `/api/v1/calendar/events`).
  const isAuthenticatedContext = calendarScopeKey.startsWith('auth:');
  const { data: userCalendars = [] } = useCalendarsQuery({ enabled: isAuthenticatedContext });
  const createEventMutation = useCreateEventMutation('UTC');
  const updateEventMutation = useUpdateEventMutation();
  const deleteEventMutation = useDeleteEventMutation();
  const [eventFormOpen, setEventFormOpen] = useState(false);
  const [eventFormError, setEventFormError] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<{
    readonly visible: boolean;
    readonly message?: string;
    readonly conflictVersion?: number;
    readonly serverEvent?: CalendarEventEntity;
    readonly pendingPayload?: EventFormSubmitPayload;
  }>({ visible: false });

  // Live backend event history for the tapped event (`GET /api/v1/calendar/{id}/history`).
  const [eventHistory, setEventHistory] = useState<readonly EconomicEvent[]>([]);
  const [eventHistoryLoading, setEventHistoryLoading] = useState(false);
  const [eventHistoryError, setEventHistoryError] = useState<string | null>(null);
  const historyReqSeqRef = useRef(0);

  useEffect(() => {
    if (!inspectedEvent || inspectedEvent.backendId === undefined) {
      setEventHistory([]);
      setEventHistoryLoading(false);
      setEventHistoryError(null);
      return;
    }

    const controller = new AbortController();
    const seq = ++historyReqSeqRef.current;
    setEventHistory([]);
    setEventHistoryLoading(true);
    setEventHistoryError(null);

    fetchEconomicEventHistory(inspectedEvent.backendId, {
      limit: 5,
      signal: controller.signal,
    })
      .then((rows) => {
        if (historyReqSeqRef.current !== seq || controller.signal.aborted) return;
        setEventHistory(rows);
      })
      .catch((err: unknown) => {
        if (historyReqSeqRef.current !== seq || controller.signal.aborted) return;
        const msg = err instanceof Error && err.message ? err.message : 'Unable to load release history.';
        setEventHistoryError(msg);
      })
      .finally(() => {
        if (historyReqSeqRef.current === seq) {
          setEventHistoryLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [inspectedEvent, calendarScopeKey]);

  const activeMode: CalendarSelectionMode =
    activeTab === 'range' ? 'range' : activeTab === 'multiple' ? 'multiple' : 'single';

  // Fetches live broker economic calendar events for the requested month window.
  // Never fabricates or falls back to local mock events on failure.
  const fetchMonthEconomicEvents = useCallback(
    async (window: CalendarFetchWindow): Promise<readonly TradingCalendarEvent[]> => {
      const rawEvents = await fetchEconomicCalendarData({
        fromMs: window.fromMs,
        toMs: window.toMs,
        forceRefresh: window.forceRefresh,
        signal: window.signal,
      });
      return mapEconomicEventsToCalendarEvents(rawEvents);
    },
    [],
  );

  const handleBack = useCallback(() => {
    safeRouterBack(router, '/quotes');
  }, [router]);

  const handleToggleWeekStart = useCallback(() => {
    setWeekStartsOn((prev) => (prev === 1 ? 0 : 1));
  }, []);

  const handleClearSelection = useCallback(() => {
    if (activeMode === 'range') {
      setSelectedRange(EMPTY_RANGE);
    } else if (activeMode === 'multiple') {
      setSelectedDates([]);
    } else {
      setSelectedDate(null);
    }
    setInspectedEvent(null);
  }, [activeMode]);

  const handleDismissInspectedEvent = useCallback(() => {
    setInspectedEvent(null);
  }, []);

  const handleOpenCreateEvent = useCallback(() => {
    setEventFormError(null);
    setEventFormOpen(true);
  }, []);

  const handleCloseEventForm = useCallback(() => {
    setEventFormError(null);
    setEventFormOpen(false);
  }, []);

  const handleSubmitEventForm = useCallback(
    async (payload: EventFormSubmitPayload) => {
      setEventFormError(null);
      try {
        if (payload.mode === 'create' && payload.createInput) {
          await createEventMutation.mutateAsync({ input: payload.createInput });
          setEventFormOpen(false);
        } else if (payload.mode === 'edit' && payload.eventId && payload.updateInput) {
          await updateEventMutation.mutateAsync({
            eventId: payload.eventId,
            patch: payload.updateInput,
            scope: payload.scope,
            expectedVersion: payload.expectedVersion,
          });
          setEventFormOpen(false);
        }
      } catch (err: unknown) {
        if (err instanceof CalendarApiError && err.isConflict) {
          setEventFormOpen(false);
          setConflictState({
            visible: true,
            message: err.message,
            conflictVersion: err.conflictVersion,
            serverEvent: err.serverEvent,
            pendingPayload: payload,
          });
          return;
        }
        setEventFormError(err instanceof Error ? err.message : 'Unable to save calendar event.');
      }
    },
    [createEventMutation, updateEventMutation],
  );

  const handleDeleteEvent = useCallback(
    async (eventId: string, scope: RecurrenceEditScope) => {
      setEventFormError(null);
      try {
        await deleteEventMutation.mutateAsync({ eventId, scope });
        setEventFormOpen(false);
      } catch (err: unknown) {
        setEventFormError(err instanceof Error ? err.message : 'Unable to delete calendar event.');
      }
    },
    [deleteEventMutation],
  );

  const handleReloadAfterConflict = useCallback(() => {
    setConflictState({ visible: false });
  }, []);

  const handleOverwriteAfterConflict = useCallback(async () => {
    const pending = conflictState.pendingPayload;
    const nextVersion = conflictState.conflictVersion ?? conflictState.serverEvent?.version;
    setConflictState({ visible: false });
    if (pending && pending.mode === 'edit' && pending.eventId && pending.updateInput) {
      await handleSubmitEventForm({
        ...pending,
        expectedVersion: nextVersion,
      });
    }
  }, [conflictState, handleSubmitEventForm]);

  const selectionSummary = useMemo(
    () => formatSelectionSummary(activeMode, selectedDate, selectedRange, selectedDates),
    [activeMode, selectedDate, selectedDates, selectedRange],
  );

  const hasClearableSelection =
    (activeMode === 'range' && selectedRange.startDate !== null) ||
    (activeMode === 'multiple' && selectedDates.length > 0);

  return (
    <Screen noBottomInset style={styles.root}>
      <View
        style={[
          styles.topBar,
          { paddingTop: Math.max(insets.top, 6) },
        ]}
      >
        <FastPressable
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
          activateOnPressIn
          onPress={handleBack}
          style={({ pressed }) => [
            styles.backButton,
            pressed && styles.backButtonPressed,
          ]}
          testID="trading-calendar-back-button"
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </FastPressable>

        <View style={styles.topBarTitleWrap}>
          <Text
            accessibilityRole="header"
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
            numberOfLines={1}
            style={styles.topBarTitle}
          >
            {t('Calendar')}
          </Text>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            numberOfLines={1}
            style={styles.topBarSubtitle}
          >
            UTC · {weekStartsOn === 1 ? 'Mon–Sun' : 'Sun–Sat'}
          </Text>
        </View>

        <FastPressable
          accessibilityRole="button"
          accessibilityLabel={`Switch week start to ${weekStartsOn === 1 ? 'Sunday' : 'Monday'}`}
          onPress={handleToggleWeekStart}
          style={styles.weekStartChip}
          testID="trading-calendar-week-start-toggle"
        >
          <Ionicons name="calendar-outline" size={14} color={T.accent} />
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            numberOfLines={1}
            style={styles.weekStartChipText}
          >
            {weekStartsOn === 1 ? 'Mon' : 'Sun'}
          </Text>
        </FastPressable>

        {isAuthenticatedContext ? (
          <FastPressable
            accessibilityRole="button"
            accessibilityLabel="Create calendar event"
            onPress={handleOpenCreateEvent}
            style={styles.weekStartChip}
            testID="trading-calendar-create-button"
          >
            <Ionicons name="add" size={18} color={T.accent} />
          </FastPressable>
        ) : null}
      </View>

      <View
        style={[
          styles.body,
          { paddingBottom: Math.max(insets.bottom, 12) },
        ]}
      >
        <View accessibilityRole="tablist" style={styles.modeRail}>
          {TAB_CONFIG.map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <FastPressable
                key={`calendar-tab-${tab.id}`}
                accessibilityRole="tab"
                accessibilityLabel={tab.label}
                accessibilityState={{ selected: isSelected }}
                onPress={() => {
                  setActiveTab(tab.id);
                  setInspectedEvent(null);
                }}
                style={[styles.modeTab, isSelected && styles.modeTabActive]}
                testID={`trading-calendar-tab-${tab.id}`}
              >
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  numberOfLines={1}
                  style={[styles.modeTabText, isSelected && styles.modeTabTextActive]}
                >
                  {tab.label}
                </Text>
              </FastPressable>
            );
          })}
        </View>

        {activeTab !== 'events' ? (
          <View style={styles.summaryCard} testID="trading-calendar-selection-summary">
            <Text
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
              numberOfLines={2}
              style={styles.summaryText}
            >
              {selectionSummary}
            </Text>
            {hasClearableSelection ? (
              <FastPressable
                accessibilityRole="button"
                accessibilityLabel="Clear date selection"
                onPress={handleClearSelection}
                style={styles.clearButton}
                testID="trading-calendar-clear-button"
              >
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={styles.clearButtonText}
                >
                  Clear
                </Text>
              </FastPressable>
            ) : null}
          </View>
        ) : null}

        <Calendar<TradingCalendarEvent>
          mode={activeMode}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          selectedRange={selectedRange}
          onSelectRange={setSelectedRange}
          selectedDates={selectedDates}
          onSelectDates={setSelectedDates}
          weekStartsOn={weekStartsOn}
          locale={locale}
          timezone="utc"
          fixedSixRows
          collapsible
          enableHorizontalPaging
          showTodayButton
          showAgenda
          cacheScopeKey={calendarScopeKey}
          fetchEvents={fetchMonthEconomicEvents}
          onEventPress={setInspectedEvent}
          emptyAgendaTitle="No economic events"
          emptyAgendaSubtitle="Tap another day or swipe across months to explore live releases."
          style={styles.calendarFlex}
          testID="trading-calendar-widget"
        />

        {inspectedEvent ? (
          <View style={styles.eventDetailBanner} testID="trading-calendar-inspected-event">
            <View style={styles.eventDetailHeader}>
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
                numberOfLines={2}
                style={styles.eventDetailTitle}
              >
                {inspectedEvent.title}
              </Text>
              <FastPressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss event details"
                onPress={handleDismissInspectedEvent}
                style={styles.clearButton}
              >
                <Ionicons name="close" size={18} color={T.textSub} />
              </FastPressable>
            </View>

            {inspectedEvent.subtitle ? (
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
                style={styles.eventDetailMeta}
              >
                {inspectedEvent.subtitle}
              </Text>
            ) : null}

            {inspectedEvent.source ? (
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={styles.eventDetailMeta}
              >
                Source: {inspectedEvent.source}
              </Text>
            ) : null}

            {eventHistoryLoading ? (
              <View style={styles.historyLoadingRow}>
                <ActivityIndicator size="small" color={T.accent} />
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={styles.eventDetailMeta}
                >
                  Loading recent releases...
                </Text>
              </View>
            ) : eventHistoryError ? (
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={styles.eventDetailMeta}
              >
                {eventHistoryError}
              </Text>
            ) : eventHistory.length > 0 ? (
              <View style={styles.historyList}>
                {eventHistory.slice(0, 3).map((row) => {
                  const rowDate =
                    typeof row.eventTimeMs === 'number' && Number.isFinite(row.eventTimeMs)
                      ? timestampToIsoDate(row.eventTimeMs, 'utc')
                      : (row.date?.slice(0, 10) ?? '');
                  const figures = [
                    row.actual ? `Act ${row.actual}` : '',
                    row.forecast ? `Est ${row.forecast}` : '',
                    row.previous ? `Prev ${row.previous}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <View key={`history-${row.id}`} style={styles.historyRow}>
                      <Text
                        allowFontScaling
                        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
                        style={styles.historyRowDate}
                      >
                        {rowDate}
                      </Text>
                      <Text
                        allowFontScaling
                        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
                        numberOfLines={1}
                        style={styles.historyRowValue}
                      >
                        {figures}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      <EventFormModal
        visible={eventFormOpen}
        mode="create"
        initialDate={selectedDate ?? todayUtc}
        calendars={userCalendars}
        defaultTimezone="UTC"
        isSubmitting={createEventMutation.isPending || updateEventMutation.isPending || deleteEventMutation.isPending}
        serverError={eventFormError}
        onClose={handleCloseEventForm}
        onSubmit={handleSubmitEventForm}
        onDelete={handleDeleteEvent}
      />

      <ConflictResolutionModal
        visible={conflictState.visible}
        message={conflictState.message}
        conflictVersion={conflictState.conflictVersion}
        serverEvent={conflictState.serverEvent}
        onReloadServer={handleReloadAfterConflict}
        onOverwriteWithLocal={handleOverwriteAfterConflict}
        onDismiss={handleReloadAfterConflict}
      />
    </Screen>
  );
});
