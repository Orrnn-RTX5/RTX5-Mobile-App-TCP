// =============================================================================
// FILE: ObjectsHomeView.tsx
//
// What this file does:
// The first view of the Objects page (before any editor is opened). The user sees:
// - a header with a back arrow, the title, a "+" (or check mark) button and a subtitle such as
//   "XAUUSD chart objects";
// - "Actions": Add object, Add text, Add text level;
// - "Controls": switches to lock all drawings or hide all drawings;
// - "Main chart": the list of drawings on this chart with their count, each with "Hidden" /
//   "Locked" marks, or an empty message when there are none.
//
// Two screens draw this view: the real Objects screen, and a display-only copy (ObjectsLaunchPage)
// that appears at once when the user taps Objects on the chart, while the real screen is still
// loading under it. Sharing this file keeps both looking exactly the same.
//
// Main pieces, in order:
// 1. formatObjectsHomeSubtitle: the header subtitle.
// 2. selectObjectsChartDrawings: the drawings of one chart pane when the chart is split.
// 3. buildObjectsDisplayDrawings: turns saved drawings into list rows.
// 4. ObjectsScreenHeader: the top bar.
// 5. ObjectsHomeSections: the three sections.
// =============================================================================

import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

// Icons, React Native parts, tool icons, drawing types and helpers, row components and styles.
/**
 * The Objects page as it first appears: its header and the Actions, Controls
 * and Main chart sections. Both the real screen and the display-only copy
 * that a tap reveals render these, so the two cannot drift apart.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { FlatList, Platform, Text, View, useWindowDimensions, type ListRenderItem, type StyleProp, type ViewStyle } from 'react-native';
import { TvText, TvTrendLine } from '../components/ChartToolbarIcons';
import type { ChartDrawingKind, PersistedChartDrawing } from '../drawingPersistence';
import {
  DRAWING_TOOL_META,
  buildLegacyDrawingDescription,
  type DisplayDrawing,
} from './drawingMeta';
import { ActionRow, ToggleRow } from './rows';
import type { ObjectsScreenStyles } from './styles';

// Guard React.memo for VM sandbox source tests where `react` is stubbed as `{}`.
const safeMemo: typeof React.memo =
  typeof React?.memo === 'function'
    ? React.memo
    : (((component: any) => component) as typeof React.memo);

// Fixed row height matching `styles.objectRow.minHeight` (70) for O(1) FlatList getItemLayout.
const OBJECT_ROW_ITEM_HEIGHT = 70;

const extractDrawingRowKey = (item: DisplayDrawing) => item.id;

const getDrawingRowItemLayout = (_data: ArrayLike<DisplayDrawing> | null | undefined, index: number) => ({
  length: OBJECT_ROW_ITEM_HEIGHT,
  offset: OBJECT_ROW_ITEM_HEIGHT * index,
  index,
});

const ObjectDrawingRow = safeMemo(function ObjectDrawingRow({
  drawing,
  isFirst,
  isLast,
  showDivider,
  virtualized,
  isDark,
  styles,
  t,
  onSelectDrawing,
}: {
  drawing: DisplayDrawing;
  isFirst: boolean;
  isLast: boolean;
  showDivider: boolean;
  virtualized: boolean;
  isDark: boolean;
  styles: ObjectsScreenStyles;
  t: Translate;
  onSelectDrawing: (drawingId: string) => void;
}) {
  // Icon and colour of the tool (a grey trend line icon for old name-only drawings).
  const meta = drawing.kind ? DRAWING_TOOL_META[drawing.kind] : null;
  const Icon = meta?.Icon ?? TvTrendLine;
  const accent = meta?.accent ?? '#64748B';

  const handlePress = React.useCallback(
    () => onSelectDrawing(drawing.id),
    [drawing.id, onSelectDrawing],
  );

  const rowContent = (
    <>
      {/* Tapping a row opens the actions for that drawing. */}
      <Pressable
        style={({ pressed }) => [styles.objectRow, pressed && styles.rowPressed]}
        onPress={handlePress}
      >
        {/* Left side: tool icon, drawing name and description. */}
        <View style={styles.rowLeft}>
          <View style={[styles.rowIconWrap, { backgroundColor: `${accent}18` }]}>
            <Icon color={accent} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle} numberOfLines={1} maxFontSizeMultiplier={1.35}>{drawing.label}</Text>
            <Text style={styles.rowSubtitle} numberOfLines={1} maxFontSizeMultiplier={1.35}>{drawing.description}</Text>
          </View>
        </View>

        {/* Right side: "Hidden" and "Locked" pills when they apply. */}
        <View style={styles.objectRowRight}>
          {drawing.hidden ? (
            <View style={styles.hiddenPill}>
              <Text style={styles.hiddenPillText} maxFontSizeMultiplier={1.35}>{t('Hidden')}</Text>
            </View>
          ) : null}
          {drawing.locked ? (
            <View style={styles.lockedPill}>
              <Text style={styles.lockedPillText} maxFontSizeMultiplier={1.35}>{t('Locked')}</Text>
            </View>
          ) : null}

          {/* State icon: a lock when locked, a crossed eye when hidden, otherwise an open
              eye. */}
          <Ionicons
            name={drawing.locked ? 'lock-closed-outline' : (drawing.hidden ? 'eye-off-outline' : 'eye-outline')}
            size={18}
            color={isDark ? '#64748B' : '#94A3B8'}
          />

          {/* Arrow on the right. */}
          <Ionicons name="chevron-forward" size={18} color={isDark ? '#475569' : '#94A3B8'} />
        </View>
      </Pressable>

      {/* A thin divider between rows (not after the last one). */}
      {showDivider ? <View style={styles.panelDivider} /> : null}
    </>
  );

  if (!virtualized) {
    return rowContent;
  }

  return (
    <View
      style={[
        styles.panel,
        {
          borderTopLeftRadius: isFirst ? 14 : 0,
          borderTopRightRadius: isFirst ? 14 : 0,
          borderBottomLeftRadius: isLast ? 14 : 0,
          borderBottomRightRadius: isLast ? 14 : 0,
          borderTopWidth: isFirst ? 1 : 0,
          borderBottomWidth: isLast ? 1 : 0,
        },
      ]}
    >
      {rowContent}
    </View>
  );
});

// The translate function: gives the text in the user's language.
type Translate = (key: string) => string;

// Example: "XAU/USD" becomes "XAUUSD chart objects" (slashes removed).
/** Header subtitle of the page while no editor is open. */
export const formatObjectsHomeSubtitle = (chartSymbol: string, t: Translate) =>
  `${chartSymbol.replace(/\//g, '')} ${t('chart objects')}`;

// "Chart Windows" can split the chart into several panes. When split, only the drawings of the
// pane that opened Objects are shown; otherwise all drawings of the symbol.
/**
 * The drawings one chart pane owns when Chart Windows is split; all of them
 * otherwise. Same rule as the pane filter in ObjectsScreen, which also writes
 * edits back to that pane.
 */
export function selectObjectsChartDrawings(
  allChartDrawings: PersistedChartDrawing[],
  chartWindowScoped: boolean,
  chartWindowPaneId: string | undefined,
): PersistedChartDrawing[] {
  return chartWindowScoped
    ? allChartDrawings.filter(
      (drawing) => drawing.chartWindowPaneId === chartWindowPaneId,
    )
    : allChartDrawings;
}

// Turns saved drawings into rows for the list. When there are no saved drawing records, it falls
// back to an old list that has only drawing names (never for a split chart).
/** Rows of the Main chart section, from drawing records or the legacy label list. */
export function buildObjectsDisplayDrawings(
  chartDrawings: PersistedChartDrawing[],
  legacyChartDrawings: string[],
  chartWindowScoped: boolean,
  t: Translate,
): DisplayDrawing[] {
  // Normal case: one row per saved drawing, deduplicated by `drawing.id` so list keys never collide.
  if (chartDrawings.length > 0) {
    const seenIds = new Set<string>();
    const rows: DisplayDrawing[] = [];
    for (const drawing of chartDrawings) {
      if (!drawing?.id || seenIds.has(drawing.id)) {
        continue;
      }
      seenIds.add(drawing.id);
      const meta = DRAWING_TOOL_META[drawing.kind];

      // Text drawings also show their text after the description.
      const extraText = (drawing.kind === 'text' || drawing.kind === 'textLevel') && drawing.text ? ` | ${drawing.text}` : '';

      rows.push({
        id: drawing.id,
        label: drawing.label,
        description: `${t(meta.description)}${extraText}`,
        hidden: drawing.hidden,
        locked: Boolean(drawing.locked),
        kind: drawing.kind,
        text: drawing.text,
        supportsVisibility: true,
      });
    }
    return rows;
  }

  // Old name-only drawings: they cannot be hidden, locked or edited one by one.
  // Keep `id: label` for the first occurrence and suffix duplicates with `#count` so keys stay unique.
  const legacyLabels = chartWindowScoped ? [] : legacyChartDrawings;
  const labelCounts = new Map<string, number>();
  const usedLegacyIds = new Set<string>();
  return legacyLabels.map((label) => {
    const count = (labelCounts.get(label) ?? 0) + 1;
    labelCounts.set(label, count);
    let id = count === 1 ? label : `${label}#${count}`;
    let extra = count;
    while (usedLegacyIds.has(id)) {
      extra += 1;
      id = `${label}#${extra}`;
    }
    usedLegacyIds.add(id);

    return {
      id,
      label,
      description: t(buildLegacyDrawingDescription(label)),
      hidden: false,
      locked: false,
      kind: null,
      supportsVisibility: false,
    };
  });
}

/**
 * The top bar of the Objects page: back arrow, centred title, an action button and a subtitle. The
 * action is "+" (open the Add object list) or a check mark (close the open editor).
 */
export const ObjectsScreenHeader = safeMemo(function ObjectsScreenHeader({
  title,
  subtitle,
  action,
  topInset,
  isDark,
  styles,
  onBack,
  onAction,
}: {
  title: string;
  subtitle: string;

  /** 'add' opens the Add object sheet; 'done' closes the open editor. */
  action: 'add' | 'done';
  topInset: number;
  isDark: boolean;
  styles: ObjectsScreenStyles;
  onBack: () => void;
  onAction: () => void;
}) {
  return (
    // Space at the top for the phone's status bar (the "inset"), plus a small gap.
    <View style={[styles.header, { paddingTop: Math.max(topInset, 0) + 8 }]}>
      <View style={styles.headerRow}>
        {/* Back arrow. It reacts as soon as the finger touches (not on release), so going back
            feels fast. The hit area is larger than the icon. */}
        <Pressable
          onPress={onBack}
          activateOnPressIn
          hitSlop={16}
          style={styles.headerButton}
        >
          <Ionicons name="arrow-back" size={24} color={isDark ? '#F8FAFC' : '#0F172A'} />
        </Pressable>

        {/* Page title on one line. */}
        <Text style={styles.headerTitle} numberOfLines={1}>
          {title}
        </Text>

        {/* Action button (+ or check mark), also reacting on first touch with no delay. */}
        <Pressable
          onPress={onAction}
          activateOnPressIn
          activateOnTouchStart
          unstable_pressDelay={0}
          hitSlop={16}
          style={styles.headerButton}
        >
          <Ionicons name={action === 'done' ? 'checkmark' : 'add'} size={24} color="#3B82F6" />
        </Pressable>
      </View>

      {/* Subtitle under the title, for example "XAUUSD chart objects". */}
      <Text style={styles.headerSubtitle} numberOfLines={1}>
        {subtitle}
      </Text>
    </View>
  );
});

/**
 * The three sections of the Objects page: Actions, Controls and the list of drawings ("Main
 * chart"). All taps are sent to the parent through the callback props.
 */
export const ObjectsHomeSections = safeMemo(function ObjectsHomeSections({
  displayDrawings,
  chartLockAll,
  chartHideAll,
  isDark,
  styles,
  t,
  onOpenAddObject,
  onSelectTool,
  onSetLockAll,
  onSetHideAll,
  onSelectDrawing,
  virtualized = false,
  contentContainerStyle,
}: {
  displayDrawings: DisplayDrawing[];
  chartLockAll: boolean;
  chartHideAll: boolean;
  isDark: boolean;
  styles: ObjectsScreenStyles;
  t: Translate;
  onOpenAddObject: () => void;
  onSelectTool: (tool: ChartDrawingKind) => void;
  onSetLockAll: (value: boolean) => void;
  onSetHideAll: (value: boolean) => void;
  onSelectDrawing: (drawingId: string) => void;
  virtualized?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  const rawFontScale = typeof useWindowDimensions === 'function' ? useWindowDimensions()?.fontScale : 1;
  const fontScale = typeof rawFontScale === 'number' && Number.isFinite(rawFontScale) && rawFontScale > 0 ? rawFontScale : 1;
  const useUniformLayout = fontScale <= 1.05;
  const handleSelectTextTool = React.useCallback(() => onSelectTool('text'), [onSelectTool]);
  const handleSelectTextLevelTool = React.useCallback(() => onSelectTool('textLevel'), [onSelectTool]);

  const headerSections = (
    <>
      {/* "Actions" section. */}
      <Text style={styles.sectionLabel}>{t('Actions')}</Text>
      <View style={styles.panel}>
        {/* "Add object": opens the list of all drawing tools. */}
        <ActionRow
          label={t('Add object')}
          description={t('Trend line, fib zone, highlight and more')}
          accent="#2563EB"
          Icon={TvTrendLine}
          onPress={onOpenAddObject}
          showDivider
          styles={styles}
          isDark={isDark}
        />

        {/* "Add text": starts the text tool on the chart. */}
        <ActionRow
          label={t('Add text')}
          description={t('Place a text label on the chart')}
          accent="#1D4ED8"
          Icon={TvText}
          onPress={handleSelectTextTool}
          showDivider
          styles={styles}
          isDark={isDark}
        />

        {/* "Add text level": starts the text price level tool. */}
        <ActionRow
          label={t('Add text level')}
          description={t('Mark a horizontal price level')}
          accent="#2962FF"
          Icon={TvText}
          onPress={handleSelectTextLevelTool}
          styles={styles}
          isDark={isDark}
        />
      </View>

      {/* "Controls" section. */}
      <Text style={styles.sectionLabel}>{t('Controls')}</Text>
      <View style={styles.panel}>
        {/* "Locked all": when on, drawings cannot be moved or changed on the chart. */}
        <ToggleRow
          label={t('Locked all')}
          description={t('Prevent object edits on the chart')}
          value={chartLockAll}
          onValueChange={onSetLockAll}
          styles={styles}
          isDark={isDark}
        />
        <View style={styles.panelDivider} />

        {/* "Hidden all": when on, no drawing is shown on the chart. */}
        <ToggleRow
          label={t('Hidden all')}
          description={t('Hide every drawing on the chart')}
          value={chartHideAll}
          onValueChange={onSetHideAll}
          styles={styles}
          isDark={isDark}
        />
      </View>

      {/* "Main chart" title with the number of drawings. */}
      <View style={styles.objectsHeader}>
        <Text style={styles.sectionLabel}>{t('Main chart')}</Text>
        <View style={styles.countBadge}>
          <Text style={styles.countText}>{displayDrawings.length}</Text>
        </View>
      </View>
    </>
  );

  const emptySection = (
    <View style={[styles.panel, styles.emptyPanel]}>
      <Ionicons name="layers-outline" size={36} color={isDark ? '#334155' : '#94A3B8'} />
      <Text style={styles.emptyTitle}>{t('No objects on this chart')}</Text>
      <Text style={styles.emptySubtitle}>{t('Use Add object or Add text to place a new chart object.')}</Text>
    </View>
  );

  const footerSection = displayDrawings.length > 0 ? (
    <Text style={styles.footerHint}>
      {t('Tap an object row for rename, lock, clone, hide, or delete.')}
    </Text>
  ) : null;

  const drawingCount = displayDrawings.length;
  const renderVirtualizedRow = React.useCallback<ListRenderItem<DisplayDrawing>>(
    ({ item, index }) => (
      <ObjectDrawingRow
        drawing={item}
        isFirst={index === 0}
        isLast={index === drawingCount - 1}
        showDivider={index < drawingCount - 1}
        virtualized
        isDark={isDark}
        styles={styles}
        t={t}
        onSelectDrawing={onSelectDrawing}
      />
    ),
    [drawingCount, isDark, onSelectDrawing, styles, t],
  );

  if (virtualized) {
    return (
      <FlatList
        data={displayDrawings}
        keyExtractor={extractDrawingRowKey}
        renderItem={renderVirtualizedRow}
        getItemLayout={useUniformLayout ? getDrawingRowItemLayout : undefined}
        ListHeaderComponent={headerSections}
        ListEmptyComponent={emptySection}
        ListFooterComponent={footerSection}
        contentContainerStyle={contentContainerStyle}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews={Platform.OS === 'android' && useUniformLayout}
      />
    );
  }

  return (
    <>
      {headerSections}

      {/* No drawings yet: show an empty message with a layers icon. */}
      {displayDrawings.length === 0 ? (
        emptySection
      ) : (
        // One memoized row per drawing (display-only launch copy inside non-scrolling container).
        <View style={styles.panel}>
          {displayDrawings.map((drawing, index) => (
            <ObjectDrawingRow
              key={drawing.id}
              drawing={drawing}
              isFirst={index === 0}
              isLast={index === drawingCount - 1}
              showDivider={index < drawingCount - 1}
              virtualized={false}
              isDark={isDark}
              styles={styles}
              t={t}
              onSelectDrawing={onSelectDrawing}
            />
          ))}
        </View>
      )}

      {/* Hint under the list, only when there are drawings. */}
      {footerSection}
    </>
  );
});
