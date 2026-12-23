// =============================================================================
// FILE: src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the main MT5-style Server Journal table and toolbar shown inside
// `JournalScreen`. It lets traders inspect live server and terminal event logs
// (Time, Code, Type, Source, Latency, Message), filter them by time range, log
// type, mode, or keyword search, see the latest order execution latency, copy/
// share the filtered table as TSV, and tap any row to view its full details.
//
// HOW IT WORKS:
// 1. Loads authenticated server logs through `useServerJournal`, including a
//    one-shot background prewarm when hidden and 15-second auto-refresh when
//    focused.
// 2. Merges server logs with local client-side order latency samples
//    (`mergeTerminalTradeJournalLogs`), filters them by the active toolbar
//    controls, and collapses back-to-back duplicate lines (`collapseRepeatedJournalRows`)
//    so noisy repeated messages never bury real trade rows.
// 3. Keeps newest entries pinned to the top when Auto-Follow (`↑ Auto`) is on,
//    pauses Auto-Follow automatically when the user scrolls down, and resets
//    all filters whenever the user leaves the Journal screen.
// 4. Uses a horizontally scrollable `ScrollView` wrapping a virtualized
//    `FlatList` for crisp monospace columns, plus a bottom sheet
//    (`JournalRowDetail`) when a user taps a row.
//
// WORDS USED:
// - Server journal vs. local trade journal: this panel displays technical
//   broker/terminal event logs from `GET /api/v2/journal` (logins, order fills,
//   errors, network latencies), NOT personal reflection notes.
// - Debounce: waits 150ms (`SEARCH_DEBOUNCE_MS`) after typing stops before
//   updating `search` so every keystroke does not fire a network request.
// - TSV (Tab-Separated Values): plain text columns separated by tabs so copied
//   rows paste cleanly into spreadsheets; shared via React Native's `Share`
//   sheet because production builds do not bundle a native clipboard module.
// - Auto-follow: automatically scrolls back to the top whenever fresh rows
//   arrive while the user is already near the top of the list.
// - Order latency: how many milliseconds elapsed between sending an order and
//   receiving confirmation from the broker server.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../../ui/components/FastPressable';
import {
  getOrderLatencySamples,
  subscribeOrderLatencySamples,
  type OrderLatencySample,
} from '../../../../state/orderLatencyTelemetry';
import {
  JOURNAL_DEFAULT_MODE,
  JOURNAL_DEFAULT_TYPE,
  JOURNAL_MODES,
  JOURNAL_TYPES,
  TIME_RANGES,
  buildJournalTsv,
  collapseRepeatedJournalRows,
  countJournalRecords,
  filterJournalRows,
  formatJournalCode,
  formatJournalDateTime,
  formatJournalMessage,
  formatJournalTableDateTime,
  formatJournalType,
  formatLatency,
  journalRowKeys,
  journalTypeTone,
  mergeTerminalTradeJournalLogs,
  resolveJournalTradeLatencyDisplay,
  type JournalLogEntry,
} from './journalModel';
import { useServerJournal } from './useServerJournal';
import { makeJournalPalette, type JournalPalette } from './journalPalette';
import { useAppForeground } from '../../../../hooks/useAppForeground';
import { useIosScrollPauseHandlers } from '../../../../utils/iosScrollPauseState';
import { FONT_SIZE, FONT_WEIGHT, MAX_FONT_SIZE_MULTIPLIER } from '../../../../ui/theme/typography';

// Layout metrics, debounce timings, and monospace font used across the log table.
const SEARCH_DEBOUNCE_MS = 150;
const COPY_FEEDBACK_MS = 2000;
const AUTO_FOLLOW_THRESHOLD_PX = 40;
const TABLE_ROW_HEIGHT = 34;
const TABLE_CONTENT_MIN_WIDTH = 694;
const WIDE_TOOLBAR_MIN_WIDTH_DP = 680;
const MONO_FONT = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

// Visual feedback state for the Copy/Share toolbar button.
type CopyStatus = 'idle' | 'copied' | 'error';

// Props controlling focus, authentication scope, theme, translation, and optional top header slot.
type ServerJournalPanelProps = {
  isScreenFocused: boolean;
  isAuthenticated: boolean;
  sessionScope: string;
  isDark: boolean;
  t: (key: string) => string;

  /** Rendered above the toolbar (e.g. the session summary card). */
  header?: React.ReactNode;
  bottomInset?: number;
};

// Returns singular "entry" or plural "entries" translated for accessibility announcements.
const entriesWord = (count: number, t: (key: string) => string) => t(count === 1 ? 'entry' : 'entries');

/**
 * MT5-style server journal (web terminal `JournalTab` parity): authenticated
 * server rows from GET /api/v2/journal, mobile filters, TSV sharing and
 * auto-follow.
 */
export const ServerJournalPanel = React.memo(function ServerJournalPanel({
  isScreenFocused,
  isAuthenticated,
  sessionScope,
  isDark,
  t,
  header,
  bottomInset = 0,
}: ServerJournalPanelProps) {
  // Resolve theme colors, responsive toolbar layout, and scaled row height for accessibility fonts.
  const palette = useMemo(() => makeJournalPalette(isDark), [isDark]);
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
  const { width, fontScale: rawFontScale } = useWindowDimensions();
  const usableWidth = Math.max(0, width - insets.left - insets.right);
  const isWideToolbar = usableWidth >= WIDE_TOOLBAR_MIN_WIDTH_DP;
  const tableMinWidth = Math.max(usableWidth, TABLE_CONTENT_MIN_WIDTH);
  const fontScale = Math.max(1, Number.isFinite(rawFontScale) && rawFontScale > 0 ? rawFontScale : 1);
  const rowHeight = Math.round(TABLE_ROW_HEIGHT * fontScale);

  // Filter state: never persisted; every visit starts from the defaults.
  const [logType, setLogType] = useState<number>(JOURNAL_DEFAULT_TYPE);
  const [logMode, setLogMode] = useState<number>(JOURNAL_DEFAULT_MODE);
  const [timeRange, setTimeRange] = useState<number>(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const [detailRow, setDetailRow] = useState<JournalLogEntry | null>(null);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [latencySamples, setLatencySamples] = useState<OrderLatencySample[]>(() => getOrderLatencySamples());
  const retainedLatencyRef = useRef<{ scope: string; value?: number }>({ scope: sessionScope, value: undefined });
  const copySequenceRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<FlatList<JournalLogEntry>>(null);

  // Clear remembered last-trade latency whenever the signed-in account or server changes.
  useEffect(() => {
    if (retainedLatencyRef.current.scope !== sessionScope) {
      retainedLatencyRef.current = { scope: sessionScope, value: undefined };
    }
  }, [sessionScope]);

  // Subscribe to client-side order execution latency samples only while focused so hidden Journal
  // never runs state updates offscreen; immediately syncs when Journal gains focus.
  useEffect(() => {
    if (!isScreenFocused) return undefined;
    setLatencySamples(getOrderLatencySamples());

    return subscribeOrderLatencySamples(() => {
      setLatencySamples(getOrderLatencySamples());
    });
  }, [isScreenFocused]);

  // Fetch authenticated server journal logs (prewarming once while hidden, polling while focused).
  const journal = useServerJournal({
    active: isScreenFocused,

    // This panel only mounts once the retained body is allowed to prewarm, so
    // the hidden layer may fill its rows once before the first visit.
    prewarm: !isScreenFocused,
    isAuthenticated,
    sessionScope,
    mode: logMode,
    type: logType,
    filter: search,
    timeRangeHours: timeRange,
  });

  // Periodic cutoff tick (every 30s while focused + foregrounded + rolling timeRange active) so
  // `2h` / `Today` windows age out rows cleanly even if server rows are unchanged.
  const appForeground = useAppForeground();
  const [rollingNowMs, setRollingNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isScreenFocused || !appForeground || timeRange <= 0) return undefined;
    setRollingNowMs(Date.now());
    const timer = setInterval(() => setRollingNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [appForeground, isScreenFocused, timeRange]);

  // The retained sidebar host keeps this component mounted while hidden.
  // Reset on blur so the next visit starts from the web-terminal defaults
  // without first dispatching a request for filters from the previous visit.
  useEffect(() => {
    if (isScreenFocused) return;
    copySequenceRef.current += 1;
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setLogType(JOURNAL_DEFAULT_TYPE);
    setLogMode(JOURNAL_DEFAULT_MODE);
    setTimeRange(0);
    setSearchInput('');
    setSearch('');
    setAutoScroll(true);
    setShowAdvancedFilters(false);
    setCopyStatus('idle');
    setDetailRow(null);
    setIsPullRefreshing(false);
  }, [isScreenFocused]);

  // Search is debounced; while pending the filters are "settling".
  useEffect(() => {
    if (searchInput === search) return undefined;
    const timer = setTimeout(() => setSearch(searchInput), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, searchInput]);

  const isFilterSettling = searchInput !== search;

  // Combine broker server rows with local order latency telemetry for the current account.
  const reconciledLogs = useMemo(
    () => (isAuthenticated
      ? mergeTerminalTradeJournalLogs(journal.serverLogs, latencySamples, sessionScope)
      : []),
    [isAuthenticated, journal.serverLogs, latencySamples, sessionScope],
  );

  // Runs of one repeated line (e.g. "Position history loaded") fold into a
  // single row, so they cannot push a trade row and its latency off screen.
  const filteredLogs = useMemo(() => collapseRepeatedJournalRows(filterJournalRows(reconciledLogs, {
    timeRangeHours: timeRange,
    type: logType,
    mode: logMode,
    search,
    responseMatchesRequest: journal.responseMatchesRequest,
    nowMs: timeRange > 0 ? rollingNowMs : Date.now(),
  })), [journal.responseMatchesRequest, logMode, logType, reconciledLogs, rollingNowMs, search, timeRange]);

  // Compute the headline "Last trade latency" readout, keeping the most recent value across refreshes.
  const latestTradeLatencyInfo = useMemo(() => {
    if (!isAuthenticated) return { latencyMs: undefined, text: '—' };
    const prevRetained = retainedLatencyRef.current.scope === sessionScope
      ? retainedLatencyRef.current.value
      : undefined;

    const resolved = resolveJournalTradeLatencyDisplay(
      latencySamples,
      reconciledLogs,
      sessionScope,
      prevRetained,
    );

    if (resolved.latencyMs !== undefined) {
      retainedLatencyRef.current = { scope: sessionScope, value: resolved.latencyMs };
    }

    return resolved;
  }, [isAuthenticated, latencySamples, reconciledLogs, sessionScope]);

  // Build stable unique row keys so scrolling and incremental updates reuse list cells cleanly.
  const rowKeys = useMemo(() => journalRowKeys(filteredLogs), [filteredLogs]);
  const keyByRow = useMemo(() => {
    const map = new Map<JournalLogEntry, string>();
    filteredLogs.forEach((row, index) => map.set(row, rowKeys[index]));
    return map;
  }, [filteredLogs, rowKeys]);

  // Derive button enablement and error visibility from the current fetch and filter state.
  const ownsCurrentRequest = journal.scopeHasLoaded && journal.responseMatchesRequest && !isFilterSettling;
  const scopeFetchError = isFilterSettling ? null : journal.scopeFetchError;
  const busy = isFilterSettling || journal.isLoading || journal.isRefreshing;
  const canCopy = ownsCurrentRequest && filteredLogs.length > 0;
  const canRefresh = isAuthenticated && !isFilterSettling && !journal.isLoading && !journal.isRefreshing;

  // Copy feedback resets whenever what would be copied changes.
  useEffect(() => {
    copySequenceRef.current += 1;
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setCopyStatus('idle');
  }, [logMode, logType, search, searchInput, sessionScope, timeRange]);

  // Cancel any pending copy-status reset timer if the panel unmounts.
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  // Stop the pull-to-refresh spinner once the background journal refresh finishes.
  useEffect(() => {
    if (!journal.isRefreshing) setIsPullRefreshing(false);
  }, [journal.isRefreshing]);

  // Immediately refresh the server journal whenever a new local trade telemetry
  // sample lands while Journal is open so users do not wait for the next poll.
  // Track the monotonic sample sequence (NOT `.length`) so auto-refresh continues
  // working cleanly once the 200-sample ring buffer is full.
  const latestLatencySampleSequence =
    latencySamples.length > 0 ? latencySamples[latencySamples.length - 1].sequence : 0;
  const prevLatencySampleSequenceRef = useRef(latestLatencySampleSequence);
  useEffect(() => {
    const prevSequence = prevLatencySampleSequenceRef.current;
    prevLatencySampleSequenceRef.current = latestLatencySampleSequence;
    if (isScreenFocused && isAuthenticated && latestLatencySampleSequence > prevSequence) {
      journal.manualRefresh();
    }
  }, [isAuthenticated, isScreenFocused, journal.manualRefresh, latestLatencySampleSequence]);

  const autoScrollRef = useRef(autoScroll);
  autoScrollRef.current = autoScroll;
  const filteredLogsLengthRef = useRef(filteredLogs.length);
  filteredLogsLengthRef.current = filteredLogs.length;
  const lastScrollOffsetYRef = useRef(0);
  const isUserTouchingScrollRef = useRef(false);

  // Jumps the log table to its newest edge without animation so incoming rows stay visible,
  // skipping while the user is actively touching/dragging or already scrolled below the top edge.
  const scrollJournalListToNewest = useCallback((newestAtTop = true) => {
    if (isUserTouchingScrollRef.current) return;
    if (newestAtTop) {
      if (lastScrollOffsetYRef.current > 2) return;
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    } else {
      listRef.current?.scrollToEnd({ animated: false });
    }
  }, []);

  // Keep newest logs at the top of the table (matching the WebTerminal table).
  useEffect(() => {
    if (autoScroll && filteredLogs.length > 0) {
      scrollJournalListToNewest(true);
    }
  }, [autoScroll, filteredLogs, scrollJournalListToNewest]);

  // Intercept Android hardware back button while the row-detail sheet is open so it closes the sheet first.
  useEffect(() => {
    if (!isScreenFocused || !detailRow) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setDetailRow(null);
      return true;
    });

    return () => subscription.remove();
  }, [detailRow, isScreenFocused]);

  // Close the row-detail sheet automatically if the user navigates away from the Journal screen.
  useEffect(() => {
    if (!isScreenFocused) setDetailRow(null);
  }, [isScreenFocused]);

  // Enables auto-follow when the user is near the top of the table, and pauses it when scrolled down.
  // Compares against a ref first so onScroll never triggers redundant React state updates mid-scroll.
  const syncAutoScrollForOffset = useCallback((offsetY: number) => {
    lastScrollOffsetYRef.current = offsetY;
    const nearTop = offsetY < AUTO_FOLLOW_THRESHOLD_PX;
    if (autoScrollRef.current !== nearTop) {
      autoScrollRef.current = nearTop;
      setAutoScroll(nearTop);
    }
  }, []);

  const handleScrollBeginDrag = useCallback(() => {
    isUserTouchingScrollRef.current = true;
  }, []);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    syncAutoScrollForOffset(event.nativeEvent.contentOffset.y);
  }, [syncAutoScrollForOffset]);

  const handleScrollSettle = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    isUserTouchingScrollRef.current = false;
    syncAutoScrollForOffset(event.nativeEvent.contentOffset.y);
  }, [syncAutoScrollForOffset]);

  const iosScrollPauseHandlers = useIosScrollPauseHandlers({
    onScrollBeginDrag: handleScrollBeginDrag,
    onScrollEndDrag: handleScrollSettle,
    onMomentumScrollEnd: handleScrollSettle,
  });

  const handleContentSizeChange = useCallback(() => {
    if (autoScrollRef.current && !isUserTouchingScrollRef.current && filteredLogsLengthRef.current > 0) {
      scrollJournalListToNewest(true);
    }
  }, [scrollJournalListToNewest]);

  // Exports all currently filtered journal rows as tab-separated text via the native share sheet.
  const handleCopy = useCallback(() => {
    if (!canCopy) return;
    const sequence = ++copySequenceRef.current;
    const count = filteredLogs.length;
    const finish = (status: CopyStatus) => {
      if (sequence !== copySequenceRef.current) return;
      setCopyStatus(status);
      AccessibilityInfo.announceForAccessibility(status === 'copied'
        ? `${count} ${t('filtered journal')} ${entriesWord(count, t)} ${t('copied')}`
        : t('Unable to copy the filtered journal'));

      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (sequence === copySequenceRef.current) setCopyStatus('idle');
      }, COPY_FEEDBACK_MS);
    };

    // The installed production binaries ship no clipboard native module, so
    // the TSV goes through the core Share sheet, which offers Copy on both
    // platforms. A dismissed sheet is not a failure.
    Share.share({ message: buildJournalTsv(filteredLogs) })
      .then((result) => {
        if (result.action === Share.dismissedAction) {
          if (sequence === copySequenceRef.current) setCopyStatus('idle');
          return;
        }

        finish('copied');
      })
      .catch(() => finish('error'));
  }, [canCopy, filteredLogs, t]);

  // Triggers a manual server journal refresh when the user pulls down on the log table.
  const handlePullRefresh = useCallback(() => {
    if (!canRefresh) return;
    setIsPullRefreshing(true);
    journal.manualRefresh();
  }, [canRefresh, journal]);

  // Renders one fixed-height monospace log row with Time, Code, Type, Source, Latency, and Message columns.
  const renderRow = useCallback(({ item }: { item: JournalLogEntry }) => (
    <JournalTableRow
      item={item}
      palette={palette}
      rowHeight={rowHeight}
      styles={styles}
      onSelect={setDetailRow}
    />
  ), [palette, rowHeight, styles]);

  // Precomputes fixed row offsets so the virtualized list can jump to top or scroll quickly without measuring.
  const getItemLayout = useCallback((_: ArrayLike<JournalLogEntry> | null | undefined, index: number) => ({
    length: rowHeight,
    offset: rowHeight * index,
    index,
  }), [rowHeight]);

  // Resolves the precomputed stable key for each rendered journal log item.
  const keyExtractor = useCallback(
    (item: JournalLogEntry, index: number) => keyByRow.get(item) ?? String(index),
    [keyByRow],
  );

  const listContentContainerStyle = useMemo(
    () => ({ paddingBottom: bottomInset + 16 }),
    [bottomInset],
  );

  const listEmptyComponent = useMemo(
    () => <Text style={styles.emptyText}>{t('No journal entries for the selected filters')}</Text>,
    [styles.emptyText, t],
  );

  const listRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={isPullRefreshing && journal.isRefreshing}
        onRefresh={handlePullRefresh}
        tintColor={palette.loadingText}
        colors={[palette.chipActiveBg]}
      />
    ),
    [handlePullRefresh, isPullRefreshing, journal.isRefreshing, palette.chipActiveBg, palette.loadingText],
  );

  // Formatted toolbar labels for record count, latest order latency, refresh state, and copy state.
  const recordsLabel = `${countJournalRecords(filteredLogs)} ${t('records')}`;
  const latencySummaryLabel = `${t('Last trade latency')}: ${latestTradeLatencyInfo.text}`;
  const refreshLabel = journal.isLoading ? t('Loading…') : journal.isRefreshing ? t('Refreshing…') : t('Refresh');
  const copyLabel = copyStatus === 'copied' ? t('Copied') : copyStatus === 'error' ? t('Failed') : t('Copy');

  // Shared strip showing record count, last trade latency, and Refresh button (inline on tablets, second row on phones).
  const telemetryAndRefreshGroup = (
    <>
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={styles.recordsText}>{recordsLabel}</Text>
      <View style={styles.verticalDivider} />
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={styles.latencySummaryText}>{latencySummaryLabel}</Text>
      <View style={styles.toolbarSpacer} />
      <Pressable
        style={[styles.refreshButton, !canRefresh && styles.refreshDisabled]}
        onPress={journal.manualRefresh}
        activateOnPressIn
        unstable_pressDelay={0}
        disabled={!canRefresh}
        latencyLabel="journal.refresh"
        accessibilityRole="button"
        accessibilityLabel={t('Refresh journal')}
        accessibilityHint={refreshLabel}
      >
        {journal.isLoading || journal.isRefreshing
          ? <ActivityIndicator size="small" color={palette.refreshText} />
          : <Ionicons name="refresh" size={13} color={palette.refreshText} />}
        <Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button} style={styles.refreshButtonText}>{t('Refresh')}</Text>
      </Pressable>
    </>
  );

  // Top filter toolbar: time-range chips, Copy/Filters buttons, collapsible Type/Mode/Search drawer, and error banner.
  const toolbar = (
    <View style={[styles.toolbar, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={styles.toolbarPrimaryRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentContainerStyle={styles.primaryControlsContent}
        >
          {/* Quick time-window selector chips (e.g. All, 1h, 6h, 24h) */}
          <View style={styles.rangeGroup}>
            {TIME_RANGES.map((range) => {
              const selected = range.hours === timeRange;

              return (
                <Pressable
                  key={range.label}
                  style={[styles.chip, selected && styles.chipActive]}
                  onPress={() => setTimeRange(range.hours)}
                  latencyLabel={`journal.range.${range.label}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome} style={[styles.chipText, selected && styles.chipTextActive]}>{t(range.label)}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.verticalDivider} />

          {/* Export filtered logs as tab-separated text */}
          <Pressable
            style={[
              styles.toolButton,
              copyStatus === 'copied' && styles.copyCopied,
              copyStatus === 'error' && styles.copyFailed,
              !canCopy && styles.disabled,
            ]}
            onPress={handleCopy}
            disabled={!canCopy}
            latencyLabel="journal.copy"
            accessibilityRole="button"
            accessibilityLabel={t('Copy filtered journal')}
            accessibilityHint={`${t('Copy')} ${filteredLogs.length} ${t('filtered journal')} ${entriesWord(filteredLogs.length, t)}`}
          >
            <Ionicons
              name={copyStatus === 'copied' ? 'checkmark' : 'copy-outline'}
              size={13}
              color={copyStatus === 'copied' ? palette.copiedText : copyStatus === 'error' ? palette.errorText : palette.toolText}
            />
            <Text
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
              style={[
                styles.toolText,
                copyStatus === 'copied' && { color: palette.copiedText },
                copyStatus === 'error' && { color: palette.errorText },
              ]}
            >
              {copyLabel}
            </Text>
          </Pressable>

          {/* Toggle button for the expandable Type, Mode, keyword search, and auto-follow panel */}
          <Pressable
            style={[styles.filterToggleBtn, showAdvancedFilters && styles.toolButtonOn]}
            onPress={() => setShowAdvancedFilters((open) => !open)}
            latencyLabel="journal.filters"
            accessibilityRole="button"
            accessibilityState={{ expanded: showAdvancedFilters }}
          >
            <Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button} style={[styles.toolText, showAdvancedFilters && { color: palette.chipActiveText }]}>{t('Filters')}</Text>
          </Pressable>
        </ScrollView>

        {isWideToolbar ? (
          <View style={styles.wideTelemetryInline}>
            {telemetryAndRefreshGroup}
          </View>
        ) : null}
      </View>

      {!isWideToolbar ? (
        <View style={styles.toolbarSecondaryRow}>
          {telemetryAndRefreshGroup}
        </View>
      ) : null}

      {/* Expandable advanced filter controls for log type, mode, message search, and auto-follow */}
      {showAdvancedFilters ? (
        <View style={styles.filterPanel}>
          <Text style={styles.fieldLabel}>{t('Type').toUpperCase()}</Text>
          <View style={styles.optionWrap} accessibilityLabel={t('Journal type')}>
            {JOURNAL_TYPES.map((option) => {
              const selected = option.value === logType;

              return (
                <Pressable
                  key={option.value}
                  style={[styles.option, selected && styles.chipActive]}
                  onPress={() => setLogType(option.value)}
                  latencyLabel={`journal.type.${option.label}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>{t(option.label)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.fieldLabel}>{t('Mode').toUpperCase()}</Text>
          <View style={styles.optionWrap} accessibilityLabel={t('Journal mode')}>
            {JOURNAL_MODES.map((option) => {
              const selected = option.value === logMode;

              return (
                <Pressable
                  key={option.value}
                  style={[styles.option, selected && styles.chipActive]}
                  onPress={() => setLogMode(option.value)}
                  latencyLabel={`journal.mode.${option.label}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>{t(option.label)}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.searchRow}>
            <View style={styles.searchBox}>
              <Ionicons name="search" size={14} color={palette.fieldLabel} />
              <TextInput
                value={searchInput}
                onChangeText={setSearchInput}
                placeholder={t('Filter messages…')}
                placeholderTextColor={palette.fieldLabel}
                accessibilityLabel={t('Filter journal messages')}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.searchInput}
              />
            </View>
            <Pressable
              style={[styles.toolButton, autoScroll ? styles.autoOn : styles.autoOff]}
              onPress={() => setAutoScroll((current) => !current)}
              latencyLabel="journal.autoFollow"
              accessibilityRole="button"
              accessibilityState={{ selected: autoScroll }}
              accessibilityHint={t('Toggle auto-follow newest entries')}
            >
              <Text style={[styles.toolText, { color: autoScroll ? palette.autoOnText : palette.autoOffText }]}>
                {t('↑ Auto')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Non-blocking warning strip shown when a background refresh fails but cached rows are still visible */}
      {isAuthenticated && journal.scopeHasLoaded && scopeFetchError ? (
        <View style={styles.banner} accessibilityLiveRegion="polite">
          <Text style={styles.bannerText}>{t('Refresh failed. Showing the latest response for this account.')}</Text>
          <Pressable onPress={journal.manualRefresh} latencyLabel="journal.banner.retry" accessibilityRole="button">
            <Text style={[styles.bannerText, styles.underline]}>{t('Retry')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  // Sticky uppercase column header row aligned with every virtualized log row below it.
  const tableHeader = (
    <View style={styles.tableHead}>
      {[
        ['Time', styles.colTime],
        ['Code', styles.colCode],
        ['Type', styles.colType],
        ['Source', styles.colSource],
        ['Latency', styles.colLatency],
        ['Message', styles.colMessage],
      ].map(([label, style]) => (
        <Text key={label as string} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome} style={[styles.headCell, style as object]}>
          {t(label as string).toUpperCase()}
        </Text>
      ))}
    </View>
  );

  // Choose the main body state: signed-out prompt, initial spinner, cold-load error, or scrollable log table.
  let body: React.ReactNode;
  if (!isAuthenticated) {
    body = <Text style={styles.centerText}>{t('Sign in to view the server journal')}</Text>;
  } else if (!journal.scopeHasLoaded && (journal.isLoading || !scopeFetchError)) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={palette.loadingText} />
        <Text style={styles.centerText}>{t('Loading server journal…')}</Text>
      </View>
    );
  } else if (!journal.scopeHasLoaded && scopeFetchError) {
    body = (
      <View style={styles.center} accessibilityRole="alert">
        <Text style={styles.coldErrorTitle}>{t('Unable to load the server journal')}</Text>
        <Text style={styles.coldErrorDetail}>{scopeFetchError}</Text>
        <Pressable style={styles.retryButton} onPress={journal.manualRefresh} latencyLabel="journal.retry" accessibilityRole="button">
          <Text style={styles.retryText}>{t('Retry')}</Text>
        </Pressable>
      </View>
    );
  } else {
    body = (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator
        bounces={false}
        directionalLockEnabled
        nestedScrollEnabled
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        style={styles.tableHorizontalScroll}
        contentContainerStyle={{ minWidth: tableMinWidth, flexGrow: 1 }}
      >
        <View style={[styles.tableViewport, { width: tableMinWidth }]}>
          {tableHeader}
          <FlatList
            ref={listRef}
            style={styles.tableList}
            data={filteredLogs}
            renderItem={renderRow}
            keyExtractor={keyExtractor}
            getItemLayout={getItemLayout}
            initialNumToRender={Platform.OS === 'android' ? 12 : 18}
            maxToRenderPerBatch={Platform.OS === 'android' ? 10 : 16}
            updateCellsBatchingPeriod={Platform.OS === 'ios' ? 50 : 16}

            // Hidden, the retained list keeps only its first screen of rows:
            // enough for a complete reveal, without holding (and re-theming)
            // extra screens of rows that nobody is looking at.
            windowSize={isScreenFocused ? 4 : 1}
            removeClippedSubviews={false}
            nestedScrollEnabled
            onContentSizeChange={handleContentSizeChange}
            onScroll={handleScroll}
            scrollEventThrottle={Platform.OS === 'ios' ? 100 : 32}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            contentContainerStyle={listContentContainerStyle}
            ListEmptyComponent={listEmptyComponent}
            refreshControl={listRefreshControl}
            {...iosScrollPauseHandlers}
          />
        </View>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      enabled={Platform.OS === 'ios'}
      style={styles.root}
      accessibilityState={{ busy }}
    >
      {header}
      {toolbar}
      <View style={[styles.body, { paddingLeft: insets.left, paddingRight: insets.right }]}>{body}</View>

      {/* Slide-up inspector shown when the user taps an individual log row */}
      {detailRow ? (
        <JournalRowDetail
          row={detailRow}
          onClose={() => setDetailRow(null)}
          styles={styles}
          t={t}
          bottomInset={bottomInset}
          leftInset={insets.left}
          rightInset={insets.right}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
});

// Memoized fixed-height monospace log row so refresh spinner toggles do not
// re-render every mounted row in the FlatList.
const JournalTableRow = React.memo(function JournalTableRow({
  item,
  palette,
  rowHeight,
  styles,
  onSelect,
}: {
  item: JournalLogEntry;
  palette: JournalPalette;
  rowHeight: number;
  styles: ReturnType<typeof makeStyles>;
  onSelect: (row: JournalLogEntry) => void;
}) {
  const tone = journalTypeTone(item);
  const toneColor = tone === 'strong' ? palette.typeStrong : tone === 'faint' ? palette.typeFaint : palette.typeMuted;
  const isError = item.code !== 0;
  const code = formatJournalCode(item);
  const type = formatJournalType(item).toUpperCase();
  const latencyText = formatLatency(item.latency_ms);
  const hasLatency = item.latency_ms !== undefined;

  const handleSelectRow = useCallback(() => {
    onSelect(item);
  }, [item, onSelect]);

  return (
    <Pressable
      style={({ pressed }) => [styles.tableRow, { height: rowHeight }, pressed && styles.rowPressed]}
      onPress={handleSelectRow}
      latencyLabel="journal.row.detail"
      accessibilityRole="button"
      unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
    >
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={[styles.cell, styles.colTime]}>{formatJournalTableDateTime(item)}</Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={[styles.cell, styles.colCode, styles.codeCell, isError && styles.errorText]}>{code}</Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={[styles.cell, styles.colType, { color: toneColor }]}>{type}</Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={[styles.cell, styles.colSource, styles.sourceCell]}>{item.source}</Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={[styles.cell, styles.colLatency, hasLatency ? styles.latencyValueText : styles.latencyEmptyText]}>
        {latencyText}
      </Text>
      <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular} style={[styles.cell, styles.colMessage, { color: isError ? palette.errorText : toneColor }]}>
        {formatJournalMessage(item)}
      </Text>
    </Pressable>
  );
});

// Bottom-sheet inspector opened when a user taps any log row. Displays all
// structured metadata (timestamp, repeat count, error code, latency, order/
// position tickets, and selectable full message text).
function JournalRowDetail({
  row,
  onClose,
  styles,
  t,
  bottomInset,
  leftInset = 0,
  rightInset = 0,
}: {
  row: JournalLogEntry;
  onClose: () => void;
  styles: ReturnType<typeof makeStyles>;
  t: (key: string) => string;
  bottomInset: number;
  leftInset?: number;
  rightInset?: number;
}) {
  // A collapsed run: its own Time is the newest occurrence.
  const repeatedSince = row.repeat_count !== undefined && row.repeat_count > 1 && row.repeat_since_ms !== undefined
    ? `${row.repeat_count}× ${t('since')} ${formatJournalTableDateTime({
      datetime: Math.floor(row.repeat_since_ms / 1000),
      datetime_ms: row.repeat_since_ms,
    })}`
    : undefined;

  // Ordered label/value pairs rendered in the inspector sheet (undefined optional fields are filtered out).
  const fields: Array<[string, string | undefined]> = [
    ['Time', `${formatJournalTableDateTime(row)} (${formatJournalDateTime(row.datetime)})`],
    ['Repeated', repeatedSince],
    ['Code', formatJournalCode(row)],
    ['Type', formatJournalType(row)],
    ['Source', row.source],
    ['Latency', formatLatency(row.latency_ms)],
    ['client_order_id', row.client_order_id === undefined ? undefined : String(row.client_order_id)],
    ['request_id', row.request_id === undefined ? undefined : String(row.request_id)],
    ['order_ticket', row.order_ticket === undefined ? undefined : String(row.order_ticket)],
    ['position_ticket', row.position_ticket === undefined ? undefined : String(row.position_ticket)],
  ];

  return (
    <View style={styles.detailOverlay}>
      {/* Dimmed backdrop tap closes the row detail inspector */}
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} latencyLabel="journal.detail.backdrop" activateOnPressIn />
      <ScrollView
        style={styles.detailSheet}
        contentContainerStyle={[
          styles.detailSheetContent,
          {
            paddingBottom: bottomInset + 16,
            paddingLeft: 16 + leftInset,
            paddingRight: 16 + rightInset,
          },
        ]}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
      >
        <View style={styles.detailHeader}>
          <Text style={styles.detailTitle}>{t('Journal')}</Text>
          <Pressable onPress={onClose} latencyLabel="journal.detail.close" activateOnPressIn={Platform.OS !== 'ios'} accessibilityRole="button" accessibilityLabel={t('Close')}>
            <Ionicons name="close" size={20} color={styles.detailTitle.color} />
          </Pressable>
        </View>
        {fields.filter(([, value]) => value !== undefined).map(([label, value]) => (
          <View key={label} style={styles.detailField}>
            <Text style={styles.detailLabel}>{label.includes('_') ? label : t(label)}</Text>
            <Text selectable style={styles.detailValue}>{value}</Text>
          </View>
        ))}
        <Text style={styles.detailLabel}>{t('Message')}</Text>
        <Text selectable style={styles.detailMessage}>{row.message}</Text>
      </ScrollView>
    </View>
  );
}

// Builds the complete React Native StyleSheet for `ServerJournalPanel` from a
// `JournalPalette` color object.
function createServerJournalStyles(p: JournalPalette) {
  return StyleSheet.create({
    // --- Root Layout & Primary Toolbar ---
    root: { flex: 1, backgroundColor: p.bg },
    body: { flex: 1 },
    toolbar: {
      backgroundColor: p.toolbarBg,
      borderBottomWidth: 1,
      borderBottomColor: p.toolbarBorder,
    },

    toolbarPrimaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 10,
      paddingVertical: 6,
    },

    primaryControlsContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    rangeGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    verticalDivider: {
      width: 1,
      height: 16,
      backgroundColor: p.toolbarBorder,
      marginHorizontal: 2,
    },

    toolbarSpacer: {
      flex: 1,
      minWidth: 8,
    },

    wideTelemetryInline: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginLeft: 12,
    },

    toolbarSecondaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderTopWidth: 1,
      borderTopColor: p.divider,
    },

    // --- Filter Chips, Telemetry Counters & Action Buttons ---
    chip: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      minHeight: 26,
      borderRadius: 4,
      justifyContent: 'center',
      alignItems: 'center',
    },

    chipActive: { backgroundColor: p.chipActiveBg },
    chipText: { color: p.chipText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
    chipTextActive: { color: p.chipActiveText },
    recordsText: {
      color: p.fieldLabel,
      fontSize: FONT_SIZE.xs,
      fontVariant: ['tabular-nums'],
    },

    latencySummaryText: {
      color: p.fieldLabel,
      fontSize: FONT_SIZE.xs,
      fontVariant: ['tabular-nums'],
      flexShrink: 1,
    },

    toolButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 26,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: p.toolBorder,
      backgroundColor: p.headBg,
    },

    filterToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 26,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 4,
    },

    toolButtonOn: {
      backgroundColor: p.chipActiveBg,
    },

    toolText: { color: p.toolText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
    copyCopied: { borderColor: p.copiedBorder },
    copyFailed: { borderColor: p.failedBorder },
    disabled: { opacity: 0.45 },
    refreshButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 26,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: p.toolBorder,
      backgroundColor: p.refreshBg,
    },

    refreshButtonText: {
      color: p.refreshText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    refreshDisabled: { opacity: 0.5 },

    // --- Collapsible Filter Drawer, Search Box & Warning Banner ---
    filterPanel: {
      paddingHorizontal: 10,
      paddingTop: 6,
      paddingBottom: 10,
      gap: 6,
      borderTopWidth: 1,
      borderTopColor: p.divider,
    },

    fieldLabel: { color: p.fieldLabel, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, marginTop: 2 },
    optionWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
    option: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      minHeight: 26,
      borderRadius: 4,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: p.inputBorder,
    },

    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 4,
    },

    searchBox: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 32,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 4,
      borderWidth: 1,
      borderColor: p.inputBorder,
      backgroundColor: p.inputBg,
    },

    searchInput: { flex: 1, color: p.inputText, fontSize: FONT_SIZE.sm, paddingVertical: 0 },
    autoOn: { borderColor: p.autoOnBorder, backgroundColor: p.autoOnBg },
    autoOff: { borderColor: p.toolBorder },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: p.bannerBg,
      borderTopWidth: 1,
      borderTopColor: p.bannerBorder,
    },

    bannerText: { color: p.bannerText, fontSize: FONT_SIZE.sm, flexShrink: 1 },
    underline: { textDecorationLine: 'underline', fontWeight: FONT_WEIGHT.uiSemibold },

    // --- Monospace Log Table Columns, Rows & Empty/Error States ---
    tableHorizontalScroll: {
      flex: 1,
    },

    tableViewport: {
      flex: 1,
    },

    tableList: {
      flex: 1,
    },

    tableHead: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 32,
      paddingHorizontal: 6,
      paddingVertical: 6,
      backgroundColor: p.headBg,
      borderBottomWidth: 1,
      borderBottomColor: p.toolbarBorder,
    },

    headCell: {
      color: p.headText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
      paddingHorizontal: 4,
      letterSpacing: 0.3,
    },

    cell: {
      color: p.rowText,
      fontSize: FONT_SIZE.xs,
      lineHeight: 17,
      fontFamily: MONO_FONT,
      fontVariant: ['tabular-nums'],
    },

    colTime: { width: 166, textAlign: 'center' },
    colCode: { width: 74, textAlign: 'center', paddingHorizontal: 2 },
    colType: { width: 68, textAlign: 'center', paddingHorizontal: 2 },
    colSource: { width: 72, textAlign: 'center', paddingHorizontal: 2 },
    colLatency: { width: 72, textAlign: 'center', paddingHorizontal: 2 },
    colMessage: { flex: 1, minWidth: 230, textAlign: 'left', paddingLeft: 10, paddingRight: 12 },
    codeCell: { fontWeight: FONT_WEIGHT.uiSemibold },
    sourceCell: { color: p.typeStrong, fontWeight: FONT_WEIGHT.uiSemibold },
    latencyValueText: { color: p.rowText, fontWeight: FONT_WEIGHT.uiSemibold },
    latencyEmptyText: { color: p.typeFaint },
    tableRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 6,
      borderBottomWidth: 1,
      borderBottomColor: p.divider,
      backgroundColor: p.bg,
    },

    rowPressed: { backgroundColor: p.rowPressed },
    sourceText: { color: p.sourceText },
    errorText: { color: p.errorText },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24 },
    centerText: { color: p.loadingText, fontSize: FONT_SIZE.sm, textAlign: 'center', padding: 24 },
    coldErrorTitle: { color: p.errorText, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, textAlign: 'center' },
    coldErrorDetail: { color: p.loadingText, fontSize: FONT_SIZE.sm, textAlign: 'center' },
    retryButton: { marginTop: 4, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, borderRadius: 4, justifyContent: 'center', backgroundColor: p.retryBg },
    retryText: { color: p.retryText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold },
    emptyText: { color: p.emptyText, fontSize: FONT_SIZE.sm, fontStyle: 'italic', textAlign: 'center', padding: 24 },

    // --- Row Detail Bottom-Sheet Inspector ---
    detailOverlay: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    detailSheet: {
      backgroundColor: p.toolbarBg,
      borderTopLeftRadius: 14,
      borderTopRightRadius: 14,
      maxHeight: '80%',
    },

    detailSheetContent: {
      paddingHorizontal: 16,
      paddingTop: 12,
      gap: 6,
    },

    detailHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
    detailTitle: { color: p.rowText, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold },
    detailField: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
    detailLabel: { color: p.fieldLabel, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
    detailValue: { color: p.rowText, fontSize: FONT_SIZE.sm, fontFamily: MONO_FONT, flexShrink: 1, textAlign: 'right' },
    detailMessage: { color: p.rowText, fontSize: FONT_SIZE.md, lineHeight: 19, fontFamily: MONO_FONT },
  });
}

// Pre-cached default Light and Dark stylesheets for instant theme switches.
const DARK_JOURNAL_PALETTE = makeJournalPalette(true);
const LIGHT_JOURNAL_PALETTE = makeJournalPalette(false);
const DARK_SERVER_JOURNAL_STYLES = createServerJournalStyles(DARK_JOURNAL_PALETTE);
const LIGHT_SERVER_JOURNAL_STYLES = createServerJournalStyles(LIGHT_JOURNAL_PALETTE);

// Returns the pre-built Light or Dark StyleSheet when using a standard palette
// so theme switches avoid rebuilding styles unnecessarily.
function makeStyles(p: JournalPalette) {
  if (p === DARK_JOURNAL_PALETTE) return DARK_SERVER_JOURNAL_STYLES;
  if (p === LIGHT_JOURNAL_PALETTE) return LIGHT_SERVER_JOURNAL_STYLES;
  return createServerJournalStyles(p);
}
