// =============================================================================
// FILE: src/features/algo-bots/BacktestReportViewerScreen.tsx
// PURPOSE: Mobile MT5 Strategy Tester Backtest Report & 2D Optimization
//   Heatmap viewer (`STEP-22`).
// ARCHITECTURE:
//   - Strictly read-only viewer for synced/exported MT5 backtest reports.
//     Zero heavy strategy simulation or VM execution runs inside Mobile.
//   - Strictly reuses Mobile `useTheme()` (`ThemeColors` tokens), `Screen`,
//     `SectionHeader`, `MetricRow`, `FastPressable`, and `OVERLAY_MODAL_PROPS`
//     with ZERO invented hex/rgb colors or custom fonts.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import React, { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Line, Polyline } from 'react-native-svg';

import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { MetricRow } from '../../ui/components/MetricRow';
import { Screen } from '../../ui/components/Screen';
import { SectionHeader } from '../../ui/components/SectionHeader';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { spacing } from '../../ui/theme';
import { type ThemeColors, useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';
import {
  algoBotsWorkspaceClient,
  formatHoldingDuration,
  formatSha256Short,
  type Mt5BacktestReport,
  type Mt5HeatmapCell,
  type Mt5ReportTradeItem,
} from './algoBotsApi';

type ViewerTab = 'summary' | 'equity' | 'heatmap' | 'trades';

export type BacktestReportViewerScreenProps = Readonly<{
  isScreenFocused?: boolean;
  reports?: readonly Mt5BacktestReport[];
  initialReportId?: string;
  onBack?: () => void;
}>;

const formatMoney = (value: number, currency: string): string => {
  if (!Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  const abs = Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${abs} ${currency}`;
};

const formatUnsignedMoney = (value: number, currency: string): string => {
  if (!Number.isFinite(value)) return '—';
  return `${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
};

const formatRatio = (value: number, decimals = 2): string => {
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(decimals);
};

const formatPct = (value: number, decimals = 2): string => {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(decimals)}%`;
};

const formatPrice = (value: number): string => {
  if (!Number.isFinite(value) || value === 0) return '—';
  return value >= 100 ? value.toFixed(2) : value.toFixed(5);
};

function buildSvgPoints(
  values: readonly number[],
  width: number,
  height: number,
  minVal: number,
  maxVal: number,
  pad = 8,
): string {
  if (values.length === 0) return '';
  const span = Math.max(maxVal - minVal, 1e-6);
  const usableW = Math.max(width - pad * 2, 1);
  const usableH = Math.max(height - pad * 2, 1);

  if (values.length === 1) {
    const y = pad + usableH * (1 - (values[0] - minVal) / span);
    return `${pad},${y.toFixed(1)} ${(width - pad).toFixed(1)},${y.toFixed(1)}`;
  }

  return values
    .map((val, idx) => {
      const x = pad + (idx / (values.length - 1)) * usableW;
      const y = pad + usableH * (1 - (val - minVal) / span);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function ReportEquityChart({
  report,
  T,
  width,
}: {
  report: Mt5BacktestReport;
  T: ThemeColors;
  width: number;
}) {
  const chartWidth = Math.max(width - spacing.lg * 2 - spacing.md * 2, 220);
  const chartHeight = 190;

  const { equityPoints, balancePoints, minVal, maxVal, peakBalance } = useMemo(() => {
    const pts = report.equityCurve;
    if (pts.length === 0) {
      return {
        equityPoints: '',
        balancePoints: '',
        minVal: report.metrics.initialDeposit,
        maxVal: report.metrics.initialDeposit,
        peakBalance: report.metrics.initialDeposit,
      };
    }

    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    let maxBal = Number.NEGATIVE_INFINITY;
    const eqArr: number[] = [];
    const balArr: number[] = [];

    for (const pt of pts) {
      eqArr.push(pt.equity);
      balArr.push(pt.balance);
      minV = Math.min(minV, pt.equity, pt.balance);
      maxV = Math.max(maxV, pt.equity, pt.balance);
      if (pt.balance > maxBal) maxBal = pt.balance;
    }

    return {
      equityPoints: buildSvgPoints(eqArr, chartWidth, chartHeight, minV, maxV),
      balancePoints: buildSvgPoints(balArr, chartWidth, chartHeight, minV, maxV),
      minVal: minV,
      maxVal: maxV,
      peakBalance: maxBal,
    };
  }, [chartWidth, report.equityCurve, report.metrics.initialDeposit]);

  if (report.equityCurve.length === 0) {
    return (
      <View style={[styles.emptyCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
        <Ionicons name="analytics-outline" size={28} color={T.textMuted} />
        <Text style={[styles.emptyTitle, { color: T.text }]}>No Equity Curve Points Synced</Text>
        <Text style={[styles.emptyBody, { color: T.textSub }]}>
          This summary report includes aggregate MT5 statistics only. Re-export with equity curve series from Desktop Strategy Tester to inspect bar-by-bar curves.
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: T.glass2, borderColor: T.border }]}>
      <View style={styles.curveHeader}>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: T.trading.profit }]} />
            <Text style={[styles.legendText, { color: T.textSub }]}>Equity</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: T.accent }]} />
            <Text style={[styles.legendText, { color: T.textSub }]}>Balance</Text>
          </View>
        </View>
        <Text style={[styles.curveMetaText, { color: T.textMuted }]}>
          {report.equityCurve.length}/{report.rawEquityPointCount} pts
        </Text>
      </View>

      <Svg width={chartWidth} height={chartHeight}>
        <Line x1={8} y1={chartHeight * 0.25} x2={chartWidth - 8} y2={chartHeight * 0.25} stroke={T.borderSubtle} strokeWidth={1} />
        <Line x1={8} y1={chartHeight * 0.5} x2={chartWidth - 8} y2={chartHeight * 0.5} stroke={T.borderSubtle} strokeWidth={1} />
        <Line x1={8} y1={chartHeight * 0.75} x2={chartWidth - 8} y2={chartHeight * 0.75} stroke={T.borderSubtle} strokeWidth={1} />
        <Polyline
          points={balancePoints}
          fill="none"
          stroke={T.accent}
          strokeWidth={2}
          strokeDasharray="4,3"
        />
        <Polyline
          points={equityPoints}
          fill="none"
          stroke={T.trading.profit}
          strokeWidth={2.5}
        />
      </Svg>

      <View style={[styles.curveBoundsRow, { borderTopColor: T.borderSubtle }]}>
        <Text style={[styles.tabularSmall, { color: T.textMuted }]}>
          Min: {formatUnsignedMoney(minVal, report.depositCurrency)}
        </Text>
        <Text style={[styles.tabularSmall, { color: T.textMuted }]}>
          Peak: {formatUnsignedMoney(Math.max(maxVal, peakBalance), report.depositCurrency)}
        </Text>
      </View>
    </View>
  );
}

function ReportHeatmapView({
  report,
  T,
  isDark,
}: {
  report: Mt5BacktestReport;
  T: ThemeColors;
  isDark: boolean;
}) {
  const heatmap = report.heatmap;
  const [selectedCell, setSelectedCell] = useState<Mt5HeatmapCell | null>(null);

  const cellMap = useMemo(() => {
    const map = new Map<string, Mt5HeatmapCell>();
    if (!heatmap) return map;
    for (const c of heatmap.cells) {
      map.set(`${c.x}:${c.y}`, c);
    }
    return map;
  }, [heatmap]);

  const activeCell = useMemo(() => {
    if (selectedCell) return selectedCell;
    return heatmap?.cells.find((c) => c.isBest) ?? heatmap?.cells[0] ?? null;
  }, [heatmap, selectedCell]);

  if (!heatmap) {
    return (
      <View style={[styles.emptyCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
        <Ionicons name="grid-outline" size={28} color={T.textMuted} />
        <Text style={[styles.emptyTitle, { color: T.text }]}>No 2D Optimization Heatmap</Text>
        <Text style={[styles.emptyBody, { color: T.textSub }]}>
          Run a Grid or Genetic 2-parameter optimization on Desktop/Web Strategy Tester and sync or import the result JSON to inspect the 2D surface and In-Sample / Out-of-Sample stability here.
        </Text>
      </View>
    );
  }

  const maxAbs = Math.max(Math.abs(heatmap.maxValue), Math.abs(heatmap.minValue), 1e-6);
  const solidInk = isDark ? T.text : T.bgSecondary;

  return (
    <View style={styles.sectionStack}>
      {(heatmap.inSampleSummary || heatmap.outOfSampleSummary) && (
        <View style={[styles.card, { backgroundColor: T.glass2, borderColor: T.border }]}>
          <View style={styles.splitHeader}>
            <Text style={[styles.cardHeading, { color: T.text }]}>Walk-Forward IS vs OOS Check</Text>
            {heatmap.forwardSplitRatio !== null && (
              <View style={[styles.badgePill, { backgroundColor: T.accentGlow, borderColor: T.accent }]}>
                <Text style={[styles.badgeText, { color: T.accent }]}>
                  {Math.round(heatmap.forwardSplitRatio * 100)}/{Math.round((1 - heatmap.forwardSplitRatio) * 100)} Split
                </Text>
              </View>
            )}
          </View>
          <View style={styles.splitGrid}>
            {[heatmap.inSampleSummary, heatmap.outOfSampleSummary].map((split, idx) =>
              split ? (
                <View
                  key={`${split.label}-${idx}`}
                  style={[styles.splitCol, { backgroundColor: T.glass1, borderColor: T.borderSubtle }]}
                >
                  <Text style={[styles.splitLabel, { color: T.textMuted }]}>{split.label.toUpperCase()}</Text>
                  <Text
                    style={[
                      styles.splitNet,
                      { color: split.totalNetProfit >= 0 ? T.trading.profit : T.trading.loss },
                    ]}
                  >
                    {formatMoney(split.totalNetProfit, report.depositCurrency)}
                  </Text>
                  <Text style={[styles.splitMeta, { color: T.textSub }]}>
                    PF {formatRatio(split.profitFactor)} · RF {formatRatio(split.recoveryFactor)}
                  </Text>
                  <Text style={[styles.splitMeta, { color: T.textMuted }]}>
                    DD {formatPct(split.equityDrawdownRelativePct)} · {split.totalTrades} trades
                  </Text>
                </View>
              ) : null,
            )}
          </View>
        </View>
      )}

      <View style={[styles.card, { backgroundColor: T.glass2, borderColor: T.border }]}>
        <View style={styles.splitHeader}>
          <View style={styles.flexShrinkOne}>
            <Text style={[styles.cardHeading, { color: T.text }]}>
              2D Heatmap: {heatmap.xParam} × {heatmap.yParam}
            </Text>
            <Text style={[styles.captionText, { color: T.textMuted }]}>
              Criterion: {heatmap.metricLabel} ({heatmap.cells.length} passes)
            </Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          keyboardShouldPersistTaps="always"
          style={styles.heatmapScroll}
        >
          <View>
            <View style={styles.heatmapHeaderRow}>
              <View style={styles.heatmapAxisCorner}>
                <Text style={[styles.axisText, { color: T.textMuted }]}>{heatmap.yParam}\{heatmap.xParam}</Text>
              </View>
              {heatmap.xValues.map((xv) => (
                <View key={`x-${xv}`} style={styles.heatmapColHeader}>
                  <Text style={[styles.axisText, { color: T.textMuted }]}>{xv}</Text>
                </View>
              ))}
            </View>

            {heatmap.yValues.map((yv) => (
              <View key={`row-${yv}`} style={styles.heatmapRow}>
                <View style={styles.heatmapRowHeader}>
                  <Text style={[styles.axisText, { color: T.textMuted }]}>{yv}</Text>
                </View>
                {heatmap.xValues.map((xv) => {
                  const cell = cellMap.get(`${xv}:${yv}`);
                  const isSelected = activeCell?.x === xv && activeCell?.y === yv;
                  const ratio = cell ? Math.min(1, Math.max(0.2, Math.abs(cell.value) / maxAbs)) : 0;
                  const fillTone = !cell
                    ? T.glass1
                    : cell.value >= 0
                      ? T.trading.profit
                      : T.trading.loss;

                  return (
                    <Pressable
                      key={`cell-${xv}-${yv}`}
                      onPress={() => cell && setSelectedCell(cell)}
                      disabled={!cell}
                      style={[
                        styles.heatmapCell,
                        {
                          backgroundColor: T.glass1,
                          borderColor: cell?.isBest
                            ? T.accent
                            : isSelected
                              ? T.text
                              : T.borderSubtle,
                          borderWidth: cell?.isBest || isSelected ? 1.5 : 1,
                        },
                      ]}
                    >
                      {cell && (
                        <View
                          pointerEvents="none"
                          style={[
                            StyleSheet.absoluteFillObject,
                            styles.heatmapCellFill,
                            { backgroundColor: fillTone, opacity: ratio },
                          ]}
                        />
                      )}
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.heatmapCellText,
                          { color: cell && ratio > 0.55 ? solidInk : T.text },
                        ]}
                      >
                        {cell ? cell.value.toFixed(1) : '—'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>

        {activeCell && (
          <View style={[styles.cellInspector, { backgroundColor: T.glass1, borderColor: T.border }]}>
            <View style={styles.splitHeader}>
              <Text style={[styles.inspectorTitle, { color: T.text }]}>
                Pass #{activeCell.passIndex} ({heatmap.xParam}={activeCell.x}, {heatmap.yParam}={activeCell.y})
              </Text>
              {activeCell.isBest && (
                <View style={[styles.badgePill, { backgroundColor: T.accentGlow, borderColor: T.accent }]}>
                  <Text style={[styles.badgeText, { color: T.accent }]}>Optimal Pass</Text>
                </View>
              )}
            </View>
            <Text style={[styles.inspectorMeta, { color: T.textSub }]}>
              {heatmap.metricLabel}: {formatRatio(activeCell.value)}
              {activeCell.profit !== null ? ` · Net ${formatMoney(activeCell.profit, report.depositCurrency)}` : ''}
              {activeCell.drawdownPct !== null ? ` · DD ${formatPct(activeCell.drawdownPct)}` : ''}
            </Text>
            {(activeCell.inSampleScore !== null || activeCell.outOfSampleScore !== null) && (
              <Text style={[styles.inspectorMeta, { color: T.textMuted }]}>
                IS Score: {activeCell.inSampleScore !== null ? formatRatio(activeCell.inSampleScore) : '—'} · OOS Score:{' '}
                {activeCell.outOfSampleScore !== null ? formatRatio(activeCell.outOfSampleScore) : '—'}
                {activeCell.totalTrades !== null ? ` · ${activeCell.totalTrades} trades` : ''}
              </Text>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

function TradeItemRow({
  trade,
  currency,
  T,
}: {
  trade: Mt5ReportTradeItem;
  currency: string;
  T: ThemeColors;
}) {
  const isWin = trade.netProfit >= 0;
  return (
    <View style={[styles.tradeRow, { backgroundColor: T.glass2, borderColor: T.border }]}>
      <View style={styles.tradeRowTop}>
        <View style={styles.tradeLeftMeta}>
          <View
            style={[
              styles.sideTag,
              { backgroundColor: trade.side === 'BUY' ? T.upGlow : T.downGlow },
            ]}
          >
            <Text
              style={[
                styles.sideTagText,
                { color: trade.side === 'BUY' ? T.up : T.down },
              ]}
            >
              {trade.side}
            </Text>
          </View>
          <Text style={[styles.tradeSymbol, { color: T.text }]}>
            {trade.symbol} · {trade.volume.toFixed(2)} lot
          </Text>
        </View>
        <Text
          style={[
            styles.tradeProfit,
            { color: isWin ? T.trading.profit : T.trading.loss },
          ]}
        >
          {formatMoney(trade.netProfit, currency)}
        </Text>
      </View>
      <Text style={[styles.tradeSubLine, { color: T.textSub }]}>
        #{trade.id} · {formatPrice(trade.entryPrice)} → {formatPrice(trade.exitPrice)} · Hold {formatHoldingDuration(trade.holdingSeconds)}
      </Text>
      {(trade.mae !== 0 || trade.mfe !== 0 || trade.commission !== 0 || trade.slippage !== 0) && (
        <Text style={[styles.tradeCostLine, { color: T.textMuted }]}>
          Comm {trade.commission.toFixed(2)} · Swap {trade.swap.toFixed(2)} · MAE {trade.mae.toFixed(2)} · MFE {trade.mfe.toFixed(2)}
        </Text>
      )}
    </View>
  );
}

export const BacktestReportViewerScreenInner = React.memo(function BacktestReportViewerScreenInner({
  isScreenFocused = true,
  reports: reportsProp,
  initialReportId,
  onBack,
}: BacktestReportViewerScreenProps) {
  const T = useTheme({ active: isScreenFocused });
  const isDark = useIsDarkTheme({ active: isScreenFocused });
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const workspace = useSyncExternalStore(
    algoBotsWorkspaceClient.subscribe,
    algoBotsWorkspaceClient.getSnapshot,
    algoBotsWorkspaceClient.getSnapshot,
  );

  const reports = reportsProp ?? workspace.reports;
  const [selectedReportId, setSelectedReportId] = useState<string | null>(initialReportId ?? null);
  const [activeTab, setActiveTab] = useState<ViewerTab>('summary');
  const [importVisible, setImportVisible] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const selectedReport = useMemo(() => {
    if (reports.length === 0) return null;
    if (selectedReportId) {
      const match = reports.find((r) => r.reportId === selectedReportId);
      if (match) return match;
    }
    return reports[0];
  }, [reports, selectedReportId]);

  const handleBackPress = useCallback(() => {
    if (onBack) {
      onBack();
      return;
    }
    safeRouterBack(router, '/');
  }, [onBack]);

  const handleImportSubmit = useCallback(() => {
    setImportError(null);
    try {
      const imported = algoBotsWorkspaceClient.importReportJson(importText);
      setSelectedReportId(imported.reportId);
      setImportText('');
      setImportVisible(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    }
  }, [importText]);

  const solidInk = isDark ? T.text : T.bgSecondary;

  return (
    <Screen style={{ backgroundColor: T.bg }}>
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 8) + 6,
            backgroundColor: T.bg,
            borderBottomColor: T.borderSubtle,
          },
        ]}
      >
        <Pressable
          onPress={handleBackPress}
          hitSlop={12}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="chevron-back" size={24} color={T.text} />
        </Pressable>

        <View style={styles.headerCenter}>
          <Text numberOfLines={1} style={[styles.headerTitle, { color: T.text }]}>
            {t('Backtest Reports')}
          </Text>
          <Text numberOfLines={1} style={[styles.headerSub, { color: T.textMuted }]}>
            MT5 Strategy Tester Viewer
          </Text>
        </View>

        <Pressable
          onPress={() => {
            setImportError(null);
            setImportVisible(true);
          }}
          style={[styles.importBtn, { backgroundColor: T.glass1, borderColor: T.border }]}
          accessibilityRole="button"
          accessibilityLabel="Import Report JSON"
          testID="backtest-report-import-btn"
        >
          <Ionicons name="download-outline" size={16} color={T.accent} />
          <Text style={[styles.importBtnText, { color: T.accent }]}>Import</Text>
        </Pressable>
      </View>

      {!selectedReport ? (
        <View style={styles.emptyWrap}>
          <View style={[styles.emptyCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
            <Ionicons name="stats-chart-outline" size={34} color={T.accent} />
            <Text style={[styles.emptyTitle, { color: T.text }]}>No Synced Backtest Reports</Text>
            <Text style={[styles.emptyBody, { color: T.textSub }]}>
              Export or sync a Strategy Tester report JSON from Desktop/Web to inspect all 40+ MT5 performance metrics, equity curves, and 2D optimization heatmaps here without running heavy simulations on mobile.
            </Text>
            <Pressable
              onPress={() => {
                setImportError(null);
                setImportVisible(true);
              }}
              style={[styles.primaryBtn, { backgroundColor: T.trading.buy.primary }]}
            >
              <Text style={[styles.primaryBtnText, { color: solidInk }]}>Paste Report JSON</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <ScrollView
          style={styles.flexOne}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, 16) + 20 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
        >
          {reports.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="always"
              style={styles.reportPickerStrip}
            >
              {reports.map((rpt) => {
                const active = rpt.reportId === selectedReport.reportId;
                return (
                  <Pressable
                    key={rpt.reportId}
                    onPress={() => setSelectedReportId(rpt.reportId)}
                    style={[
                      styles.reportChip,
                      {
                        backgroundColor: active ? T.accentGlow : T.glass1,
                        borderColor: active ? T.accent : T.border,
                      },
                    ]}
                  >
                    <Text style={[styles.reportChipText, { color: active ? T.accent : T.textSub }]}>
                      {rpt.scriptName} · {rpt.symbol} {rpt.timeframe}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {/* Provenance & Simulation Fidelity Card */}
          <View style={[styles.card, { backgroundColor: T.glass2, borderColor: T.border }]}>
            <View style={styles.splitHeader}>
              <View style={styles.flexShrinkOne}>
                <Text style={[styles.reportTitle, { color: T.text }]}>{selectedReport.scriptName}</Text>
                <Text style={[styles.captionText, { color: T.textSub }]}>
                  {selectedReport.symbol} · {selectedReport.timeframe}
                  {selectedReport.periodLabel ? ` · ${selectedReport.periodLabel}` : ''}
                </Text>
              </View>
              {selectedReport.isDemoReport && (
                <View style={[styles.badgePill, { backgroundColor: T.accentGlow, borderColor: T.accent }]}>
                  <Text style={[styles.badgeText, { color: T.accent }]}>Simulated</Text>
                </View>
              )}
            </View>

            <View style={styles.tagWrap}>
              <View style={[styles.metaChip, { backgroundColor: T.glass1, borderColor: T.borderSubtle }]}>
                <Text style={[styles.metaChipText, { color: T.textSub }]}>{selectedReport.modelingMode}</Text>
              </View>
              <View style={[styles.metaChip, { backgroundColor: T.glass1, borderColor: T.borderSubtle }]}>
                <Text style={[styles.metaChipText, { color: T.textSub }]}>
                  {selectedReport.depositCurrency} 1:{selectedReport.leverage} · {selectedReport.marginMode}
                </Text>
              </View>
              {selectedReport.rx5Sha256 !== '' && (
                <View style={[styles.metaChip, { backgroundColor: T.glass1, borderColor: T.borderSubtle }]}>
                  <Text style={[styles.metaChipText, { color: T.textMuted }]}>
                    SHA {formatSha256Short(selectedReport.rx5Sha256)}
                  </Text>
                </View>
              )}
            </View>

            {selectedReport.freezeLevelParityWarning && (
              <View
                testID="freeze-level-parity-badge"
                style={[styles.warningBox, { backgroundColor: T.glass1, borderColor: T.categories.crypto }]}
              >
                <Ionicons name="warning-outline" size={18} color={T.categories.crypto} />
                <View style={styles.flexShrinkOne}>
                  <Text style={[styles.warningTitle, { color: T.categories.crypto }]}>
                    freeze_level Parity Notice ({selectedReport.freezeLevel} pts)
                  </Text>
                  <Text style={[styles.warningBody, { color: T.textSub }]}>
                    {selectedReport.parityNotice ||
                      'Live broker freeze_level, variable spreads, and order rejection rules may differ from backtest fills.'}
                  </Text>
                </View>
              </View>
            )}

            {/* 4-Metric Headline Strip */}
            <View style={[styles.kpiGrid, { borderTopColor: T.borderSubtle }]}>
              <View style={styles.kpiItem}>
                <Text style={[styles.kpiLabel, { color: T.textMuted }]}>Net Profit</Text>
                <Text
                  style={[
                    styles.kpiValue,
                    { color: selectedReport.metrics.totalNetProfit >= 0 ? T.trading.profit : T.trading.loss },
                  ]}
                >
                  {formatMoney(selectedReport.metrics.totalNetProfit, selectedReport.depositCurrency)}
                </Text>
              </View>
              <View style={styles.kpiItem}>
                <Text style={[styles.kpiLabel, { color: T.textMuted }]}>Profit Factor</Text>
                <Text style={[styles.kpiValue, { color: T.text }]}>
                  {formatRatio(selectedReport.metrics.profitFactor)}
                </Text>
              </View>
              <View style={styles.kpiItem}>
                <Text style={[styles.kpiLabel, { color: T.textMuted }]}>Equity Rel DD</Text>
                <Text style={[styles.kpiValue, { color: T.trading.loss }]}>
                  {formatPct(selectedReport.metrics.equityDrawdownRelativePct)}
                </Text>
              </View>
              <View style={styles.kpiItem}>
                <Text style={[styles.kpiLabel, { color: T.textMuted }]}>Sharpe</Text>
                <Text style={[styles.kpiValue, { color: T.text }]}>
                  {formatRatio(selectedReport.metrics.sharpeRatio)}
                </Text>
              </View>
            </View>
          </View>

          {/* Sub-tabs */}
          <View style={[styles.tabRow, { backgroundColor: T.glass1, borderColor: T.border }]}>
            {(['summary', 'equity', 'heatmap', 'trades'] as const).map((tabKey) => {
              const active = activeTab === tabKey;
              const label =
                tabKey === 'summary'
                  ? 'Metrics'
                  : tabKey === 'equity'
                    ? 'Equity'
                    : tabKey === 'heatmap'
                      ? 'Heatmap'
                      : `Trades (${selectedReport.rawTradeCount})`;
              return (
                <Pressable
                  key={tabKey}
                  onPress={() => setActiveTab(tabKey)}
                  style={[
                    styles.tabBtn,
                    active && { backgroundColor: T.trading.buy.primary },
                  ]}
                  accessibilityRole="button"
                >
                  <Text style={[styles.tabBtnText, { color: active ? solidInk : T.textSub }]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>

          {activeTab === 'summary' && (
            <View style={[styles.metricsCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
              <SectionHeader title="Profitability & Capital" rightLabel={selectedReport.depositCurrency} />
              <MetricRow label="Initial Deposit" value={formatUnsignedMoney(selectedReport.metrics.initialDeposit, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Total Net Profit" value={formatMoney(selectedReport.metrics.totalNetProfit, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Return on Deposit" value={formatPct(selectedReport.metrics.totalProfitPct)} compact withDivider />
              <MetricRow label="Gross Profit" value={formatUnsignedMoney(selectedReport.metrics.grossProfit, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Gross Loss" value={formatMoney(selectedReport.metrics.grossLoss, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="OnTester Result" value={formatRatio(selectedReport.metrics.onTesterResult, 4)} compact withDivider />

              <SectionHeader title="Drawdown Profile" rightLabel="Balance / Equity" />
              <MetricRow label="Balance DD Absolute" value={formatUnsignedMoney(selectedReport.metrics.balanceDrawdownAbsolute, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow
                label="Balance DD Maximal"
                value={`${formatUnsignedMoney(selectedReport.metrics.balanceDrawdownMaximalAmount, selectedReport.depositCurrency)} (${formatPct(selectedReport.metrics.balanceDrawdownMaximalPct)})`}
                compact
                withDivider
              />
              <MetricRow
                label="Balance DD Relative"
                value={`${formatPct(selectedReport.metrics.balanceDrawdownRelativePct)} (${formatUnsignedMoney(selectedReport.metrics.balanceDrawdownRelativeAmount, selectedReport.depositCurrency)})`}
                compact
                withDivider
              />
              <MetricRow label="Equity DD Absolute" value={formatUnsignedMoney(selectedReport.metrics.equityDrawdownAbsolute, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow
                label="Equity DD Maximal"
                value={`${formatUnsignedMoney(selectedReport.metrics.equityDrawdownMaximalAmount, selectedReport.depositCurrency)} (${formatPct(selectedReport.metrics.equityDrawdownMaximalPct)})`}
                compact
                withDivider
              />
              <MetricRow
                label="Equity DD Relative"
                value={`${formatPct(selectedReport.metrics.equityDrawdownRelativePct)} (${formatUnsignedMoney(selectedReport.metrics.equityDrawdownRelativeAmount, selectedReport.depositCurrency)})`}
                compact
                withDivider
              />
              <MetricRow label="Min Margin Level" value={formatPct(selectedReport.metrics.marginLevelMinPct)} compact withDivider />

              <SectionHeader title="Ratios & Statistical Fit" rightLabel="MT5 Suite" />
              <MetricRow label="Profit Factor" value={formatRatio(selectedReport.metrics.profitFactor)} compact withDivider />
              <MetricRow label="Expected Payoff" value={formatMoney(selectedReport.metrics.expectedPayoff, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Recovery Factor" value={formatRatio(selectedReport.metrics.recoveryFactor)} compact withDivider />
              <MetricRow label="Sharpe Ratio" value={formatRatio(selectedReport.metrics.sharpeRatio)} compact withDivider />
              <MetricRow label="AHPR" value={formatPct(selectedReport.metrics.ahprPct)} compact withDivider />
              <MetricRow label="GHPR" value={formatPct(selectedReport.metrics.ghprPct)} compact withDivider />
              <MetricRow label="LR Correlation" value={formatRatio(selectedReport.metrics.lrCorrelation, 3)} compact withDivider />
              <MetricRow label="LR Standard Error" value={formatRatio(selectedReport.metrics.lrStandardError)} compact withDivider />
              <MetricRow
                label="Z-Score (Confidence)"
                value={`${formatRatio(selectedReport.metrics.zScore)} (${formatPct(selectedReport.metrics.zScoreConfidencePct)})`}
                compact
                withDivider
              />

              <SectionHeader title="Trades & Win / Loss Distribution" rightLabel={`${selectedReport.metrics.totalTrades}`} />
              <MetricRow label="Total Trades" value={String(selectedReport.metrics.totalTrades)} compact withDivider />
              <MetricRow label="Total Deals" value={String(selectedReport.metrics.totalDeals)} compact withDivider />
              <MetricRow
                label="Long Trades (Won %)"
                value={`${selectedReport.metrics.longTradesCount} (${formatPct(selectedReport.metrics.longTradesWonPct)})`}
                compact
                withDivider
              />
              <MetricRow
                label="Short Trades (Won %)"
                value={`${selectedReport.metrics.shortTradesCount} (${formatPct(selectedReport.metrics.shortTradesWonPct)})`}
                compact
                withDivider
              />
              <MetricRow
                label="Profit Trades (%)"
                value={`${selectedReport.metrics.profitTradesCount} (${formatPct(selectedReport.metrics.profitTradesPct)})`}
                compact
                withDivider
              />
              <MetricRow
                label="Loss Trades (%)"
                value={`${selectedReport.metrics.lossTradesCount} (${formatPct(selectedReport.metrics.lossTradesPct)})`}
                compact
                withDivider
              />
              <MetricRow label="Largest Profit Trade" value={formatMoney(selectedReport.metrics.largestProfitTrade, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Largest Loss Trade" value={formatMoney(selectedReport.metrics.largestLossTrade, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Average Profit Trade" value={formatMoney(selectedReport.metrics.averageProfitTrade, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Average Loss Trade" value={formatMoney(selectedReport.metrics.averageLossTrade, selectedReport.depositCurrency)} compact withDivider />

              <SectionHeader title="Streaks, Holding & Costs" rightLabel="Execution" />
              <MetricRow
                label="Max Consecutive Wins"
                value={`${selectedReport.metrics.maxConsecutiveWinsCount} (${formatMoney(selectedReport.metrics.maxConsecutiveWinsMoney, selectedReport.depositCurrency)})`}
                compact
                withDivider
              />
              <MetricRow
                label="Max Consecutive Losses"
                value={`${selectedReport.metrics.maxConsecutiveLossesCount} (${formatMoney(selectedReport.metrics.maxConsecutiveLossesMoney, selectedReport.depositCurrency)})`}
                compact
                withDivider
              />
              <MetricRow
                label="Maximal Consecutive Profit"
                value={`${formatMoney(selectedReport.metrics.maximalConsecutiveProfitMoney, selectedReport.depositCurrency)} (${selectedReport.metrics.maximalConsecutiveProfitCount})`}
                compact
                withDivider
              />
              <MetricRow
                label="Maximal Consecutive Loss"
                value={`${formatMoney(selectedReport.metrics.maximalConsecutiveLossMoney, selectedReport.depositCurrency)} (${selectedReport.metrics.maximalConsecutiveLossCount})`}
                compact
                withDivider
              />
              <MetricRow label="Avg Consecutive Wins / Losses" value={`${formatRatio(selectedReport.metrics.averageConsecutiveWins, 1)} / ${formatRatio(selectedReport.metrics.averageConsecutiveLosses, 1)}`} compact withDivider />
              <MetricRow label="Average Holding Time" value={formatHoldingDuration(selectedReport.metrics.averageHoldingSeconds)} compact withDivider />
              <MetricRow label="Min / Max Holding Time" value={`${formatHoldingDuration(selectedReport.metrics.minHoldingSeconds)} / ${formatHoldingDuration(selectedReport.metrics.maxHoldingSeconds)}`} compact withDivider />
              <MetricRow label="Total Commission" value={formatMoney(selectedReport.metrics.totalCommission, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Total Swap" value={formatMoney(selectedReport.metrics.totalSwap, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Total Slippage" value={formatMoney(selectedReport.metrics.totalSlippage, selectedReport.depositCurrency)} compact withDivider />
              <MetricRow label="Average MFE / MAE" value={`${selectedReport.metrics.averageMfe.toFixed(2)} / ${selectedReport.metrics.averageMae.toFixed(2)}`} compact />
            </View>
          )}

          {activeTab === 'equity' && <ReportEquityChart report={selectedReport} T={T} width={width} />}
          {activeTab === 'heatmap' && <ReportHeatmapView report={selectedReport} T={T} isDark={isDark} />}
          {activeTab === 'trades' && (
            <View style={styles.sectionStack}>
              {selectedReport.trades.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: T.glass2, borderColor: T.border }]}>
                  <Ionicons name="list-outline" size={28} color={T.textMuted} />
                  <Text style={[styles.emptyTitle, { color: T.text }]}>No Synced Trades Included</Text>
                  <Text style={[styles.emptyBody, { color: T.textSub }]}>
                    Summary metrics loaded without per-trade ledger rows. Export full report JSON with deals/trades included to audit individual executions.
                  </Text>
                </View>
              ) : (
                selectedReport.trades.map((tr) => (
                  <TradeItemRow
                    key={tr.id}
                    trade={tr}
                    currency={selectedReport.depositCurrency}
                    T={T}
                  />
                ))
              )}
            </View>
          )}
        </ScrollView>
      )}

      {/* Paste / Import Synced JSON Report Modal */}
      <Modal
        {...OVERLAY_MODAL_PROPS}
        visible={importVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setImportVisible(false)}
      >
        <View style={[styles.modalBackdrop, { backgroundColor: T.bgRoot }]}>
          <Screen scroll={false} style={{ ...styles.modalContainer, backgroundColor: T.bg }}>
            <View style={[styles.header, { paddingTop: Math.max(insets.top, 8) + 6, borderBottomColor: T.borderSubtle }]}>
              <Pressable onPress={() => setImportVisible(false)} style={styles.backButton}>
                <Ionicons name="close" size={22} color={T.text} />
              </Pressable>
              <View style={styles.headerCenter}>
                <Text style={[styles.headerTitle, { color: T.text }]}>Import MT5 Report JSON</Text>
              </View>
              <View style={styles.backButton} />
            </View>

            <View style={styles.modalBody}>
              <Text style={[styles.captionText, { color: T.textSub }]}>
                Paste an exported MT5 report JSON object from Desktop Strategy Tester (metrics, equity_curve, trades, optional heatmap).
              </Text>
              <TextInput
                multiline
                value={importText}
                onChangeText={setImportText}
                placeholder='{"script_name":"EMA Cross","symbol":"EURUSD","timeframe":"M15",...}'
                placeholderTextColor={T.textDimmed}
                textAlignVertical="top"
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.jsonInput,
                  {
                    backgroundColor: T.inputBg,
                    borderColor: T.border,
                    color: T.text,
                  },
                ]}
              />
              {importError !== null && (
                <Text style={[styles.errorText, { color: T.trading.loss }]}>{importError}</Text>
              )}
              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => setImportVisible(false)}
                  style={[styles.secondaryBtn, { backgroundColor: T.glass1, borderColor: T.border }]}
                >
                  <Text style={[styles.secondaryBtnText, { color: T.text }]}>{t('Cancel')}</Text>
                </Pressable>
                <Pressable
                  onPress={handleImportSubmit}
                  style={[styles.primaryBtn, { backgroundColor: T.trading.buy.primary }]}
                >
                  <Text style={[styles.primaryBtnText, { color: solidInk }]}>Load Report</Text>
                </Pressable>
              </View>
            </View>
          </Screen>
        </View>
      </Modal>
    </Screen>
  );
});

export function BacktestReportViewerScreen(props: BacktestReportViewerScreenProps) {
  const navFocused = useIsFocused();
  return <BacktestReportViewerScreenInner {...props} isScreenFocused={props.isScreenFocused ?? navFocused} />;
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  flexShrinkOne: { flex: 1, minWidth: 0 },
  header: {
    minHeight: 60,
    paddingHorizontal: spacing.md,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
    paddingHorizontal: spacing.sm,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  headerSub: {
    fontSize: 12,
    marginTop: 1,
  },
  importBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  importBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  emptyWrap: {
    flex: 1,
    padding: spacing.lg,
    justifyContent: 'center',
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  reportPickerStrip: {
    marginBottom: 2,
  },
  reportChip: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: spacing.sm,
  },
  reportChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    borderWidth: 1,
    borderRadius: 7,
    padding: spacing.md,
    gap: spacing.sm,
  },
  metricsCard: {
    borderWidth: 1,
    borderRadius: 7,
    overflow: 'hidden',
  },
  reportTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  captionText: {
    fontSize: 12,
    lineHeight: 17,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaChip: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  metaChipText: {
    fontSize: 11,
    fontWeight: '500',
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 6,
    padding: spacing.sm,
  },
  warningTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  warningBody: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    gap: spacing.sm,
  },
  kpiItem: {
    width: '47%',
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  kpiValue: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  tabRow: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 7,
    padding: 3,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  sectionStack: {
    gap: spacing.md,
  },
  curveHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 12,
    fontWeight: '500',
  },
  curveMetaText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  curveBoundsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
    borderTopWidth: 1,
  },
  tabularSmall: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  splitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  cardHeading: {
    fontSize: 14,
    fontWeight: '600',
  },
  badgePill: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  splitGrid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  splitCol: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 6,
    padding: spacing.sm,
    gap: 2,
  },
  splitLabel: {
    fontSize: 10,
    fontWeight: '700',
  },
  splitNet: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  splitMeta: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  heatmapScroll: {
    marginTop: 4,
  },
  heatmapHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  heatmapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  heatmapAxisCorner: {
    width: 58,
    height: 28,
    justifyContent: 'center',
    paddingRight: 4,
  },
  heatmapColHeader: {
    width: 52,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 2,
  },
  heatmapRowHeader: {
    width: 58,
    height: 34,
    justifyContent: 'center',
    paddingRight: 4,
  },
  axisText: {
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  heatmapCell: {
    width: 52,
    height: 34,
    borderRadius: 3,
    marginLeft: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heatmapCellFill: {
    borderRadius: 3,
  },
  heatmapCellText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cellInspector: {
    borderWidth: 1,
    borderRadius: 6,
    padding: spacing.sm,
    gap: 4,
  },
  inspectorTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  inspectorMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  tradeRow: {
    borderWidth: 1,
    borderRadius: 6,
    padding: spacing.sm,
    gap: 4,
  },
  tradeRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tradeLeftMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sideTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 3,
  },
  sideTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  tradeSymbol: {
    fontSize: 13,
    fontWeight: '600',
  },
  tradeProfit: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tradeSubLine: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  tradeCostLine: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  modalBackdrop: {
    flex: 1,
  },
  modalContainer: {
    flex: 1,
  },
  modalBody: {
    flex: 1,
    padding: spacing.lg,
    gap: spacing.md,
  },
  jsonInput: {
    flex: 1,
    minHeight: 180,
    borderWidth: 1,
    borderRadius: 6,
    padding: spacing.md,
    fontSize: 12,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 6,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 6,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
