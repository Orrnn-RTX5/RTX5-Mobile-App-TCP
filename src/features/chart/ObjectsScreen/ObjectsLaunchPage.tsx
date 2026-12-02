// =============================================================================
// FILE: ObjectsLaunchPage.tsx
//
// What this file does:
// A display-only copy of the Objects page, used to make opening Objects from the chart feel
// instant.
//
// The problem it solves: the real Objects screen takes a moment to load after the tap. Before, the
// user first saw an empty cover, then a placeholder, then the real page. Now this copy is built in
// the background while the chart is on screen. The tap that opens Objects just shows it, and the
// real screen loads underneath and takes over. Both draw the same shared view (ObjectsHomeView)
// from the same saved data, so the switch cannot be seen.
//
// Only the back arrow works here. All other buttons do nothing, and the list cannot scroll; the
// real screen handles them once it is ready. On purpose this file has no screen state, no route
// reading and no chart data loading, so it stays cheap to build.
//
// Who uses it: the chart's action launch shell (ChartActionLaunchShell). What it uses: saved user
// settings (symbol, drawings, lock/hide all), the launch scope from chartObjectsLaunchScope (which
// chart pane Objects is for), and ObjectsHomeView.
// =============================================================================

// React tools, layout parts, saved settings, translation, theme, the launch scope and the shared
// Objects view.
import { memo, useMemo, useSyncExternalStore } from 'react';
import { Platform, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/shallow';
import { useTranslation } from '../../../i18n/useTranslation';
import { useUserPreferences } from '../../../state/userPreferences';
import { Screen } from '../../../ui/components/Screen';
import { GDark, GLight } from '../../../ui/theme/glass';
import {
  getChartObjectsLaunchScope,
  subscribeChartObjectsLaunchScope,
} from '../chartObjectsLaunchScope';
import { getChartDrawingBucketKey } from '../drawingPersistence';
import {
  ObjectsHomeSections,
  ObjectsScreenHeader,
  buildObjectsDisplayDrawings,
  formatObjectsHomeSubtitle,
  selectObjectsChartDrawings,
} from './ObjectsHomeView';
import { makeObjectsScreenStyles } from './styles';

// Does nothing. Given to every button that must not react on this copy.
const ignore = () => {};

// Props: dark or light mode, and what to do when the back arrow is tapped.
type ObjectsLaunchPageProps = Readonly<{
  isDark: boolean;
  onBack: () => void;
}>;

// memo = skip redrawing when the props did not change.
/**
 * A display-only copy of the Objects page as it first appears.
 *
 * It is built while Chart is on screen and revealed natively by the tap that
 * opens Objects. The real screen then mounts underneath the identical frame
 * and takes over. It reads the same stored drawings and toggles as the real
 * screen, so its rows are already right when it is revealed. Only Back
 * responds here; everything else waits for the real screen.
 */
export const ObjectsLaunchPage = memo(function ObjectsLaunchPage({
  isDark,
  onBack,
}: ObjectsLaunchPageProps) {
  // Read only the saved values this page needs: chart symbol, the "lock all" and "hide all"
  // switches, the old name-only drawing list and the saved drawings per symbol. The shallow
  // compare means the page redraws only when one of these values changes.
  const {
    chartSymbol,
    chartLockAll,
    chartHideAll,
    legacyChartDrawings,
    chartDrawingRecordsBySymbol,
  } = useUserPreferences(
    useShallow((state) => ({
      chartSymbol: state.chartSymbol,
      chartLockAll: state.chartLockAll,
      chartHideAll: state.chartHideAll,
      legacyChartDrawings: state.chartDrawings,
      chartDrawingRecordsBySymbol: state.chartDrawingRecordsBySymbol,
    })),
  );

  // Which chart pane Objects is for. The chart keeps this value current; this hook redraws the
  // page when it changes.
  const scope = useSyncExternalStore(
    subscribeChartObjectsLaunchScope,
    getChartObjectsLaunchScope,
    getChartObjectsLaunchScope,
  );

  // Translation function and the phone's safe-area insets (space for status bar and bottom bar).
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the style sheet for dark or light mode.
  const styles = useMemo(
    () => makeObjectsScreenStyles(isDark ? GDark : GLight, isDark),
    [isDark],
  );

  // When the chart is split into panes, only that pane's drawings are listed.
  const chartWindowPaneId = scope?.chartWindowPaneId ?? undefined;
  const chartWindowScoped = Boolean(chartWindowPaneId);

  // All saved drawings for this chart's symbol.
  const allChartDrawings = chartDrawingRecordsBySymbol[getChartDrawingBucketKey(chartSymbol)];

  // The list rows, built exactly as the real screen builds them.
  const displayDrawings = useMemo(
    () => buildObjectsDisplayDrawings(
      selectObjectsChartDrawings(allChartDrawings ?? [], chartWindowScoped, chartWindowPaneId),
      legacyChartDrawings,
      chartWindowScoped,
      t,
    ),
    [allChartDrawings, chartWindowPaneId, chartWindowScoped, legacyChartDrawings, t],
  );

  return (
    // Page with the same header and sections as the real Objects page.
    <Screen style={styles.screen}>
      {/* Header: only Back works; the "+" button does nothing here. */}
      <ObjectsScreenHeader
        title={t('Objects')}
        subtitle={formatObjectsHomeSubtitle(chartSymbol, t)}
        action="add"
        topInset={insets.top}
        isDark={isDark}
        styles={styles}
        onBack={onBack}
        onAction={ignore}
      />

      {/* The sections, frozen: no touches and no scrolling. Same bottom space as the real page. */}
      <ScrollView
        pointerEvents="none"
        scrollEnabled={false}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 24 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Actions, Controls and the drawing list, with every tap ignored. */}
        <ObjectsHomeSections
          displayDrawings={displayDrawings}
          chartLockAll={chartLockAll}
          chartHideAll={chartHideAll}
          isDark={isDark}
          styles={styles}
          t={t}
          onOpenAddObject={ignore}
          onSelectTool={ignore}
          onSetLockAll={ignore}
          onSetHideAll={ignore}
          onSelectDrawing={ignore}
        />
      </ScrollView>
    </Screen>
  );
});
