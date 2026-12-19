// =============================================================================
// FILE: src/ui/components/UiInteractionDiagnosticsOverlay.tsx
// PURPOSE: Development-only (`__DEV__`) floating HUD overlay that displays
//   real-time UI interaction latency, navigation timing, JS thread stalls, and
//   quote feed gaps on-device.
// UI ROLE:
//   - Renders nothing in production builds (`!DEV_ENABLED`) or when diagnostics
//     are toggled off in dev settings (`!enabled`).
//   - Collapsed state: renders a compact pill badge in the top-right corner
//     showing the latest interaction's next-frame latency (e.g. `UI 14ms`) with
//     a color-coded border (green = normal, amber = warning, red = slow).
//     Long-pressing the badge clears all recorded samples.
//   - Expanded state: tapping the badge opens a 300px floating inspector panel
//     listing the 8 most recent performance samples (`ACT`, `NAV`, `STALL`,
//     `FEED`); tapping any sample row expands its full multi-stage time trace.
// =============================================================================

// Import low-latency `FastPressable` aliased as `Pressable` for the HUD badge and sample rows.
import { FastPressable as Pressable } from './FastPressable';

// Import React and state/memo/effect hooks.
import React, { useEffect, useMemo, useState } from 'react';

// Import React Native layout, text, viewport dimension, and stylesheet primitives.
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

// Import safe-area inset hook so the top-right HUD badge sits cleanly below the device status bar / notch.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import the dev interaction diagnostics Zustand store hook.
import { useUiInteractionDiagnostics } from '../../dev/uiInteractionDiagnostics';

// Import formatting helpers for sample kinds, summary metrics, and detailed trace breakdowns.
import {
  buildUiPerformanceTraceMetrics,
  formatUiPerformanceSampleKind,
  formatUiPerformanceSampleMetrics,
} from '../../dev/uiPerformanceDiagnostics.helpers';

// Import active theme hook for panel text and border colors.
import { useTheme } from '../theme/useTheme';

// Import dark-mode flag hook to switch the HUD surface between dark slate and translucent white.
import { useIsDarkTheme } from '../../state/themeMode';
import { FONT_SIZE, FONT_WEIGHT } from '../theme/typography';

// Compile-time / runtime check ensuring this overlay only renders in development (`__DEV__`) builds.
const DEV_ENABLED = typeof __DEV__ !== 'undefined' && __DEV__;

// Format a numeric millisecond duration as a rounded integer string (e.g. `"16ms"`).
const formatMetric = (value: number) => `${Math.round(value)}ms`;

// Render the floating top-right dev interaction diagnostics badge and expandable inspector panel.
export function UiInteractionDiagnosticsOverlay() {
  // Zero-cost production fast-path: short-circuit before running any Zustand,
  // theme, safe-area, or window-dimension hooks when `!DEV_ENABLED`.
  if (!DEV_ENABLED) {
    return null;
  }

  return <UiInteractionDiagnosticsOverlayDev />;
}

function UiInteractionDiagnosticsOverlayDev() {
  // Read whether the diagnostics HUD is enabled before subscribing to samples or layout hooks.
  const enabled = useUiInteractionDiagnostics((state) => state.enabled);

  // Render nothing in production builds or when the developer has disabled the HUD.
  if (!DEV_ENABLED || !enabled) {
    return null;
  }

  return <UiInteractionDiagnosticsOverlayContent />;
}

function UiInteractionDiagnosticsOverlayContent() {
  // Subscribe to recorded performance samples only while dev diagnostics HUD is enabled.
  const samples = useUiInteractionDiagnostics((state) => state.samples);
  const clearSamples = useUiInteractionDiagnostics((state) => state.clearSamples);

  // Track whether the full 300px inspector panel is expanded below the badge.
  const [expanded, setExpanded] = useState(false);

  // Track which sample row is currently selected for detailed trace inspection.
  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);

  // Read active theme palette, dark-mode flag, viewport width, and hardware safe-area insets.
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const panelWidth = Math.min(300, Math.max(200, windowWidth - insets.left - insets.right - 24));

  // Grab the newest recorded sample (index 0) for the collapsed badge readout.
  const latest = samples[0] ?? null;

  // Look up the full sample object matching `selectedSampleId` when a row is selected.
  const selectedSample = useMemo(
    () => samples.find((sample) => sample.id === selectedSampleId) ?? null,
    [samples, selectedSampleId],
  );

  // Pick the badge border color based on the newest sample's severity (`slow` = red, `warning` = amber, ok = emerald, idle = slate).
  const tone = useMemo(() => {
    if (!latest) return '#64748B';
    if (latest.severity === 'slow') return '#DC2626';
    if (latest.severity === 'warning') return '#D97706';

    return '#059669';
  }, [latest]);

  // Clear `selectedSampleId` when the panel collapses or if the selected sample is evicted/cleared.
  useEffect(() => {
    if (!expanded && selectedSampleId !== null) {
      setSelectedSampleId(null);
      return;
    }

    if (selectedSampleId && !samples.some((sample) => sample.id === selectedSampleId)) {
      setSelectedSampleId(null);
    }
  }, [expanded, samples, selectedSampleId]);

  // Render an absolute-fill pass-through layer (`box-none`) anchoring the badge and panel to the top-right corner.
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <View
        pointerEvents="box-none"
        style={[
          styles.anchor,
          {
            // Position 8px below the top safe-area inset (or at least 20px from the top edge),
            // clearing right-side cutouts in landscape.
            top: Math.max(insets.top, 12) + 8,
            right: insets.right + 12,
          },
        ]}
      >
        {/* Collapsed HUD pill badge: tap to toggle the inspector panel, long-press (250ms) to clear samples */}
        <Pressable
          onPress={() => setExpanded((current) => !current)}
          onLongPress={() => {
            clearSamples();
            setExpanded(false);
          }}
          delayLongPress={250}
          style={[
            styles.badge,
            {
              backgroundColor: isDark ? 'rgba(14,20,31,0.96)' : 'rgba(255,255,255,0.96)',
              borderColor: tone,
            },
          ]}
        >
          {/* Headline showing next-frame latency of the most recent interaction */}
          <Text style={[styles.badgeTitle, { color: T.text }]}>
            UI {latest ? formatMetric(latest.nextFrameMs) : '--'}
          </Text>

          {/* Subtitle showing the action/navigation label of the most recent sample */}
          <Text style={[styles.badgeSubtitle, { color: T.textMuted }]}>
            {latest ? latest.label : 'Waiting for taps'}
          </Text>
        </Pressable>

        {/* Expanded responsive inspector panel listing recent samples and the selected sample's trace */}
        {expanded ? (
          <View
            style={[
              styles.panel,
              {
                width: panelWidth,
                backgroundColor: isDark ? 'rgba(14,20,31,0.98)' : 'rgba(255,255,255,0.98)',
                borderColor: isDark ? 'rgba(255,255,255,0.08)' : T.border,
              },
            ]}
          >
            {/* Panel header bar with title and "Hide" / "Clear" action buttons */}
            <View style={styles.panelHeader}>
              <Text style={[styles.panelTitle, { color: T.text }]}>Interaction Diagnostics</Text>
              <View style={styles.panelActions}>
                <Pressable
                  onPress={() => {
                    setSelectedSampleId(null);
                    setExpanded(false);
                  }}
                  hitSlop={8}
                  style={styles.panelAction}
                >
                  <Text style={[styles.panelActionText, { color: T.textMuted }]}>Hide</Text>
                </Pressable>
                <Pressable
                  onPress={clearSamples}
                  hitSlop={8}
                  style={styles.panelAction}
                >
                  <Text style={[styles.panelActionText, { color: T.textMuted }]}>Clear</Text>
                </Pressable>
              </View>
            </View>

            {/* Persistence hint */}
            <Text style={[styles.panelHint, { color: T.textDimmed }]}>
              Samples persist on this device in dev mode, so slow paths can be checked later without reproducing everything again.
            </Text>

            {/* List up to 8 most recent samples, or an empty-state prompt when no samples exist */}
            {samples.length === 0 ? (
              <Text style={[styles.emptyText, { color: T.textMuted }]}>
                No samples yet. Tap around the app on device and this panel will fill in.
              </Text>
            ) : (
              samples.slice(0, 8).map((sample) => (
                <Pressable
                  key={sample.id}
                  onPress={() =>
                    setSelectedSampleId((current) => (current === sample.id ? null : sample.id))
                  }
                  style={[
                    styles.sampleRow,
                    selectedSampleId === sample.id && {
                      backgroundColor: isDark ? 'rgba(37,99,235,0.14)' : 'rgba(37,99,235,0.08)',
                      borderColor: isDark ? 'rgba(96,165,250,0.45)' : 'rgba(37,99,235,0.18)',
                    },
                  ]}
                >
                  {/* Sample category tag (`ACT`, `NAV`, `STALL`, `FEED`) */}
                  <Text
                    style={[
                      styles.sampleKind,
                      {
                        color:
                          sample.kind === 'stall'
                            ? '#DC2626'
                            : sample.kind === 'feed'
                              ? '#B45309'
                              : sample.kind === 'navigation'
                                ? T.accent
                                : T.textMuted,
                      },
                    ]}
                  >
                    {formatUiPerformanceSampleKind(sample)}
                  </Text>

                  {/* Sample identifier label (e.g. `sidebar.menu.Trade`) */}
                  <Text style={[styles.sampleLabel, { color: T.text }]} numberOfLines={1}>
                    {sample.label}
                  </Text>

                  {/* Formatted timing metrics summary */}
                  <Text
                    style={[
                      styles.sampleMetrics,
                      { color: sample.severity === 'slow' ? '#DC2626' : sample.severity === 'warning' ? '#D97706' : T.textMuted },
                    ]}
                    numberOfLines={1}
                  >
                    {formatUiPerformanceSampleMetrics(sample)}
                  </Text>

                  {/* Optional extra context line (such as route pathname or symbol) */}
                  {sample.context ? (
                    <Text style={[styles.sampleContext, { color: T.textDimmed }]} numberOfLines={1}>
                      {sample.context}
                    </Text>
                  ) : null}
                </Pressable>
              ))
            )}

            {/* Detailed breakdown card shown when a specific sample row is selected */}
            {selectedSample ? (
              <View
                style={[
                  styles.traceCard,
                  {
                    backgroundColor: isDark ? 'rgba(2,6,23,0.72)' : 'rgba(248,250,252,0.92)',
                    borderColor: isDark ? 'rgba(148,163,184,0.18)' : T.border,
                  },
                ]}
              >
                <Text style={[styles.traceTitle, { color: T.text }]}>
                  {selectedSample.label}
                </Text>
                {buildUiPerformanceTraceMetrics(selectedSample).map((metric) => (
                  <View key={`${selectedSample.id}-${metric.label}`} style={styles.traceRow}>
                    <Text style={[styles.traceLabel, { color: T.textMuted }]}>{metric.label}</Text>
                    <Text style={[styles.traceValue, { color: T.text }]}>{metric.value}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            {/* Footer legend explaining sample kind abbreviations and long-press clear gesture */}
            <Text style={[styles.panelHint, { color: T.textDimmed }]}>
              Tap a sample to open its full time trace. `ACT` action, `NAV` navigation, `STALL` JS thread blocked, `FEED` quote gap. Long-press the badge to clear.
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

// Static styles for the top-right diagnostics badge, expanded sample list, and trace card.
const styles = StyleSheet.create({
  // Top-right absolute anchor with maximum z-index/elevation so it floats above modals and drawers.
  anchor: {
    position: 'absolute',
    right: 12,
    alignItems: 'flex-end',
    zIndex: 99999,
    elevation: 99999,
  },

  // Compact top-right pill badge.
  badge: {
    maxWidth: 220,
    minWidth: 124,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },

  // Bold 12px latency readout (`UI 14ms`).
  badgeTitle: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.2,
  },

  // 10px action label below the latency readout.
  badgeSubtitle: {
    marginTop: 2,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.regular,
  },

  // Expanded responsive diagnostics inspector card (width clamped dynamically to viewport + insets).
  panel: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },

  // Space-between top header row inside the expanded panel.
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },

  // Right-aligned row of "Hide" and "Clear" buttons.
  panelActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  // Bold 13px panel title.
  panelTitle: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Padding around "Hide" and "Clear" header buttons.
  panelAction: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },

  // 11px bold label for "Hide" and "Clear" buttons.
  panelActionText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Empty-state copy when no samples have been recorded yet.
  emptyText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 16,
  },

  // Selectable row card for each performance sample in the list.
  sampleRow: {
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: 12,
    marginBottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },

  // 10px extra-bold uppercase category badge (`ACT`, `NAV`, `STALL`, `FEED`).
  sampleKind: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.5,
  },

  // 11px bold sample label text.
  sampleLabel: {
    marginTop: 2,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
  },

  // 10px severity-colored timing metrics summary line.
  sampleMetrics: {
    marginTop: 2,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
  },

  // 10px muted context line below the metrics.
  sampleContext: {
    marginTop: 1,
    fontSize: FONT_SIZE.micro,
    lineHeight: 13,
  },

  // Sub-card displaying all key-value trace metrics for the currently selected sample.
  traceCard: {
    marginTop: 4,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },

  // Bold 11px title at the top of the trace breakdown card.
  traceTitle: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    marginBottom: 8,
  },

  // Key-value metric row inside `traceCard`.
  traceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 5,
  },

  // Left-side metric name in `traceCard`.
  traceLabel: {
    flexShrink: 0,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Right-aligned metric value in `traceCard`.
  traceValue: {
    flex: 1,
    fontSize: FONT_SIZE.micro,
    lineHeight: 13,
    fontWeight: FONT_WEIGHT.medium,
    textAlign: 'right',
  },

  // Small 10px instructional footer hint text.
  panelHint: {
    marginTop: 8,
    fontSize: FONT_SIZE.micro,
    lineHeight: 14,
  },
});
