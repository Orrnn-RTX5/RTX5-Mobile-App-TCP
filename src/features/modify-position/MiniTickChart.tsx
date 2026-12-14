// Small live tick chart for the modify position sheet.
// It keeps its own rolling buffer of recent ticks so the parent dialog does
// not need to redraw every time a new tick arrives.

import React, { memo, useCallback, useId, useRef, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Polygon,
  Polyline,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import { useLiveQuoteSnapshot, useLiveQuoteSubscription } from '../quotes/useLiveQuotes';
import { FONT_FAMILY, FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import type { ModifyPositionPalette } from './theme';
import type { TickSample } from './types';
import {
  computeTickChartScale,
  formatPriceWithDigits,
  resolveChartTagPositions,
} from './utils/protectionMath';

export interface MiniTickChartProps {
  dialogKey: string;
  symbol: string;
  openPrice: number;
  digits: number | null;
  active: boolean;
  showGrid: boolean;
  showPriceLines: boolean;
  palette: ModifyPositionPalette;
  height?: number;
  borderless?: boolean;
  isDark?: boolean;
  slPrice?: number;
  tpPrice?: number;
}

const RIGHT_AXIS_WIDTH = 72;
const BOTTOM_TIME_AXIS_HEIGHT = 24;
const PLOT_TOP = 6;
const CURVE_LEFT_PAD = 4;
const CURVE_RIGHT_PAD = 9;
const MAX_SAMPLES = 60;
const HORIZONTAL_GRID_FRACTIONS = [0.1, 0.3, 0.5, 0.7, 0.9];
const VERTICAL_GRID_FRACTIONS = [0.25, 0.5, 0.75];
const TAG_HEIGHT = 20;
const TAG_WIDTH = 63;

// Formats a millisecond timestamp as a local clock time with seconds.
function formatClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export const MiniTickChart = memo(function MiniTickChart({
  dialogKey,
  symbol,
  openPrice,
  digits,
  active,
  showGrid,
  showPriceLines,
  palette,
  height = 300,
  borderless = true,
  isDark = true,
  slPrice,
  tpPrice,
}: MiniTickChartProps) {
  // Start the live feed for this symbol while the chart is active.
  useLiveQuoteSubscription(symbol, active);
  // Read the newest quote snapshot on the same 80ms cadence as SL/TP and QuoteStrip
  // so chart tags, SL/TP cards, and Bid/Ask strip stay locked in frame sync.
  const snapshot = useLiveQuoteSnapshot(symbol, active, 80);

  // The measured pixel width of the chart container.
  const [width, setWidth] = useState(300);

  // Seed with live quote if fresh, else mark fallback synthetic so the first
  // real live tick replaces it cleanly without creating an artificial cliff.
  const buildInitialSamples = (): { initial: TickSample[]; isFallback: boolean } => {
    const bid = snapshot?.bid;
    const ask = snapshot?.ask;
    if (typeof bid === 'number' && typeof ask === 'number' && bid > 0 && ask > 0) {
      return { initial: [{ bid, ask, timestamp: Date.now() }], isFallback: false };
    }
    if (openPrice > 0) {
      return {
        initial: [{ bid: openPrice, ask: openPrice, timestamp: Date.now() }],
        isFallback: true,
      };
    }
    return { initial: [], isFallback: true };
  };

  // Maintain the rolling tick buffer synchronously with the current snapshot so
  // the chart never trails 1 frame behind the live quote strip or SL/TP cards.
  const samplesRef = useRef<TickSample[] | null>(null);
  const isFallbackRef = useRef<boolean>(true);
  const lastDialogKeyRef = useRef<string | null>(null);

  if (lastDialogKeyRef.current !== dialogKey || samplesRef.current === null) {
    const seed = buildInitialSamples();
    samplesRef.current = seed.initial;
    isFallbackRef.current = seed.isFallback;
    lastDialogKeyRef.current = dialogKey;
  } else if (active) {
    const bid = snapshot?.bid;
    const ask = snapshot?.ask;
    if (typeof bid === 'number' && typeof ask === 'number' && bid > 0 && ask > 0) {
      const timestamp = Date.now();
      if (isFallbackRef.current) {
        samplesRef.current = [{ bid, ask, timestamp }];
        isFallbackRef.current = false;
      } else {
        const last = samplesRef.current[samplesRef.current.length - 1];
        if (!last || bid !== last.bid || ask !== last.ask) {
          samplesRef.current = [...samplesRef.current, { bid, ask, timestamp }].slice(-MAX_SAMPLES);
        }
      }
    }
  }

  const samples = samplesRef.current;

  // Unique gradient and clip identifiers for this chart instance.
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const corridorGradientId = `miniTickCorridor-${rawId}`;
  const bidAreaGradientId = `miniTickBidArea-${rawId}`;
  const clipId = `miniTickClip-${rawId}`;

  // Remember the container width whenever the layout changes.
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0) {
      setWidth(nextWidth);
    }
  }, []);

  const plotWidth = Math.max(80, width - RIGHT_AXIS_WIDTH);
  const plotBottom = Math.max(40, height - BOTTOM_TIME_AXIS_HEIGHT);
  const plotHeight = Math.max(1, plotBottom - PLOT_TOP);
  const curveLeftX = CURVE_LEFT_PAD;
  const curveRightX = Math.max(curveLeftX + 10, plotWidth - CURVE_RIGHT_PAD);
  const curveSpanX = curveRightX - curveLeftX;

  // Work out the visible price range and time range from the buffer.
  const scale = computeTickChartScale(samples, digits);
  const { min, max, span } = scale;

  // Compute observed session window high (ask) and low (bid) for the HUD readout.
  let windowHigh: number | null = null;
  let windowLow: number | null = null;
  for (const sample of samples) {
    if (windowHigh === null || sample.ask > windowHigh) windowHigh = sample.ask;
    if (windowLow === null || sample.bid < windowLow) windowLow = sample.bid;
  }

  // A single sample is drawn as a flat line across one minute of time.
  const drawSamples: TickSample[] = samples.length === 1
    ? [
        {
          bid: samples[0].bid,
          ask: samples[0].ask,
          timestamp: samples[0].timestamp - 60_000,
        },
        samples[0],
      ]
    : samples;

  // Converts a price into a vertical pixel position inside the plot.
  const priceToY = (price: number): number => (span > 0
    ? plotBottom - ((price - min) / span) * plotHeight
    : PLOT_TOP + plotHeight / 2);

  // Plot ticks uniformly left-to-right by tick sequence (MT5 / institutional tick chart style)
  // so burst ticks always use 100% of the chart width instead of bunching at the right edge.
  const indexToX = (index: number, count: number): number => (count > 1
    ? curveLeftX + (index / (count - 1)) * curveSpanX
    : curveRightX);

  const askCoords = drawSamples.map((sample, index) => ({
    x: indexToX(index, drawSamples.length),
    y: priceToY(sample.ask),
  }));
  const bidCoords = drawSamples.map((sample, index) => ({
    x: indexToX(index, drawSamples.length),
    y: priceToY(sample.bid),
  }));

  const askPoints = askCoords.map((pt) => `${pt.x},${pt.y}`).join(' ');
  const bidPoints = bidCoords.map((pt) => `${pt.x},${pt.y}`).join(' ');

  // Closed spread ribbon between Ask and Bid lines.
  const corridorPath = drawSamples.length > 0
    ? `M ${askCoords.map((pt) => `${pt.x} ${pt.y}`).join(' L ')}`
      + ` L ${[...bidCoords].reverse().map((pt) => `${pt.x} ${pt.y}`).join(' L ')} Z`
    : '';

  // Soft luminous area fill beneath the Bid curve down to the plot baseline.
  const bidAreaPath = bidCoords.length > 0
    ? `M ${bidCoords[0].x} ${plotBottom} L ${bidCoords.map((pt) => `${pt.x} ${pt.y}`).join(' L ')} L ${bidCoords[bidCoords.length - 1].x} ${plotBottom} Z`
    : '';

  const lastSample = samples[samples.length - 1];
  const askY = lastSample ? priceToY(lastSample.ask) : PLOT_TOP;
  const bidY = lastSample ? priceToY(lastSample.bid) : PLOT_TOP;

  // Keeps the two price tags apart while preserving Ask-above-Bid order.
  const tagPositions = resolveChartTagPositions({
    askY,
    bidY,
    plotTop: PLOT_TOP,
    plotBottom,
    tagHeight: TAG_HEIGHT,
  });
  const { askTagY, bidTagY, askNeedsLeader, bidNeedsLeader } = tagPositions;

  // Visible reference overlays (Open, SL, TP) when they fall within the live price window.
  const overlayLevels: Array<{
    key: string;
    label: string;
    y: number;
    color: string;
    bg: string;
    dash: string;
    lineOpacity: number;
  }> = [];
  if (showPriceLines && span > 0) {
    const pushIfVisible = (
      key: string,
      label: string,
      price: number | undefined,
      color: string,
      bg: string,
      dash: string,
      lineOpacity: number,
    ) => {
      if (typeof price !== 'number' || !Number.isFinite(price) || !(price > 0)) return;
      if (price < min || price > max) return;
      const y = priceToY(price);
      if (y < PLOT_TOP + 12 || y > plotBottom - 8) return;
      overlayLevels.push({ key, label, y, color, bg, dash, lineOpacity });
    };
    pushIfVisible(
      'open',
      'OPEN',
      openPrice,
      isDark ? 'rgba(235, 235, 245, 0.62)' : '#64748B',
      isDark ? 'rgba(30, 30, 30, 0.90)' : 'rgba(241, 245, 249, 0.94)',
      '4 4',
      0.55,
    );
    pushIfVisible(
      'sl',
      'SL',
      slPrice,
      palette.slAccent,
      isDark ? 'rgba(127, 29, 29, 0.88)' : 'rgba(254, 226, 226, 0.94)',
      '4 3',
      0.68,
    );
    pushIfVisible(
      'tp',
      'TP',
      tpPrice,
      palette.tpAccent,
      isDark ? 'rgba(23, 37, 84, 0.90)' : 'rgba(219, 234, 254, 0.94)',
      '4 3',
      0.68,
    );
  }

  // The price labels shown beside the horizontal gridlines.
  const axisLabels = HORIZONTAL_GRID_FRACTIONS.map((fraction) => {
    const labelY = PLOT_TOP + fraction * plotHeight;
    const labelPrice = span > 0 ? scale.max - fraction * span : min;
    return { fraction, labelY, labelPrice };
  });

  const tagX = plotWidth + 5;
  const tagWidth = TAG_WIDTH;
  const narrowTimeAxis = plotWidth < 210;
  const showMidTimeLabel = !narrowTimeAxis;
  const startLabel = scale.endTs - scale.startTs < 1000
    ? formatClockTime(scale.endTs - 60_000)
    : formatClockTime(scale.startTs);
  const midLabel = scale.endTs - scale.startTs < 1000
    ? formatClockTime(scale.endTs - 30_000)
    : formatClockTime(scale.startTs + (scale.endTs - scale.startTs) / 2);
  const endLabel = formatClockTime(scale.endTs);

  const hudBg = isDark ? 'rgba(24, 24, 24, 0.84)' : 'rgba(255, 255, 255, 0.90)';
  const hudText = isDark ? 'rgba(255, 255, 255, 0.88)' : '#111827';
  const hudLiveDot = isDark ? '#22C55E' : '#16A34A';
  const hudRangeText =
    windowHigh !== null && windowLow !== null
      ? `H ${formatPriceWithDigits(windowHigh, digits)}  L ${formatPriceWithDigits(windowLow, digits)}`
      : null;
  // Measure the pill honestly for the 9px mono HUD font (~5.6px per character):
  // LIVE + ASK + BID + hairline + range, so the text never clips the pill edge.
  const hudRangePillWidth = hudRangeText ? Math.round(107 + hudRangeText.length * 5.6) : 0;
  const showHudRange =
    hudRangeText !== null && plotWidth >= 220 && hudRangePillWidth <= plotWidth - 16;
  const hudPillWidth = showHudRange ? hudRangePillWidth : 96;

  return (
    <View
      onLayout={handleLayout}
      style={borderless
        ? { width: '100%', height, borderWidth: 0, borderRadius: 0 }
        : {
            width: '100%',
            height,
            borderWidth: 1,
            borderColor: palette.chartBorder,
            borderRadius: 8,
            overflow: 'hidden',
          }}
    >
      <Svg width={width} height={height}>
        <Defs>
          <LinearGradient id={corridorGradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={palette.askColor} stopOpacity={0.18} />
            <Stop offset="100%" stopColor={palette.bidColor} stopOpacity={0.1} />
          </LinearGradient>
          <LinearGradient id={bidAreaGradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={palette.bidColor} stopOpacity={isDark ? 0.13 : 0.1} />
            <Stop offset="55%" stopColor={palette.bidColor} stopOpacity={isDark ? 0.035 : 0.025} />
            <Stop offset="100%" stopColor={palette.bidColor} stopOpacity={0} />
          </LinearGradient>
          <ClipPath id={clipId}>
            <Rect x={0} y={PLOT_TOP} width={plotWidth} height={plotHeight} />
          </ClipPath>
        </Defs>

        {/* Chart plot background and right price axis gutter. */}
        <Rect x={0} y={0} width={width} height={height} fill={palette.chartBg} />
        <Rect
          x={plotWidth}
          y={0}
          width={Math.max(0, width - plotWidth)}
          height={height}
          fill={palette.chartAxisBg}
        />

        {/* Optional dashed gridlines inside the plot area. */}
        {showGrid ? (
          <G clipPath={`url(#${clipId})`}>
            {HORIZONTAL_GRID_FRACTIONS.map((fraction) => {
              const gridY = PLOT_TOP + fraction * plotHeight;
              return (
                <Line
                  key={`h-${fraction}`}
                  x1={0}
                  y1={gridY}
                  x2={plotWidth}
                  y2={gridY}
                  stroke={palette.chartGrid}
                  strokeDasharray="2 3"
                  strokeWidth={1}
                />
              );
            })}
            {VERTICAL_GRID_FRACTIONS.map((fraction) => {
              const gridX = curveLeftX + fraction * curveSpanX;
              return (
                <Line
                  key={`v-${fraction}`}
                  x1={gridX}
                  y1={PLOT_TOP}
                  x2={gridX}
                  y2={plotBottom}
                  stroke={palette.chartGrid}
                  strokeDasharray="2 3"
                  strokeWidth={1}
                />
              );
            })}
          </G>
        ) : null}

        {/* Area fill, spread corridor, SL/TP/Open lines, glowing Ask/Bid curves, and live dots. */}
        <G clipPath={`url(#${clipId})`}>
          {bidAreaPath ? (
            <Path d={bidAreaPath} fill={`url(#${bidAreaGradientId})`} stroke="none" />
          ) : null}

          {corridorPath ? (
            <Path d={corridorPath} fill={`url(#${corridorGradientId})`} stroke="none" />
          ) : null}

          {overlayLevels.map((lvl) => (
            <Line
              key={`line-${lvl.key}`}
              x1={0}
              y1={lvl.y}
              x2={plotWidth}
              y2={lvl.y}
              stroke={lvl.color}
              strokeOpacity={lvl.lineOpacity}
              strokeDasharray={lvl.dash}
              strokeWidth={1}
            />
          ))}

          {showPriceLines && lastSample ? (
            <>
              <Line
                x1={0}
                y1={askY}
                x2={plotWidth}
                y2={askY}
                stroke={palette.askColor}
                strokeOpacity={0.5}
                strokeDasharray="2 3"
                strokeWidth={1}
              />
              <Line
                x1={0}
                y1={bidY}
                x2={plotWidth}
                y2={bidY}
                stroke={palette.bidColor}
                strokeOpacity={0.5}
                strokeDasharray="2 3"
                strokeWidth={1}
              />
            </>
          ) : null}

          {askPoints ? (
            <>
              <Polyline
                points={askPoints}
                fill="none"
                stroke={palette.askColor}
                strokeOpacity={isDark ? 0.16 : 0.1}
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Polyline
                points={askPoints}
                fill="none"
                stroke={palette.askColor}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : null}

          {bidPoints ? (
            <>
              <Polyline
                points={bidPoints}
                fill="none"
                stroke={palette.bidColor}
                strokeOpacity={isDark ? 0.18 : 0.11}
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Polyline
                points={bidPoints}
                fill="none"
                stroke={palette.bidColor}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : null}

          {lastSample ? (
            <>
              <Circle cx={curveRightX} cy={askY} r={6.5} fill={palette.askColor} fillOpacity={0.18} />
              <Circle cx={curveRightX} cy={bidY} r={6.5} fill={palette.bidColor} fillOpacity={0.18} />
              <Circle cx={curveRightX} cy={askY} r={3} fill={palette.askColor} />
              <Circle cx={curveRightX} cy={bidY} r={3} fill={palette.bidColor} />
              <Circle cx={curveRightX} cy={askY} r={1.1} fill="#ffffff" fillOpacity={0.9} />
              <Circle cx={curveRightX} cy={bidY} r={1.1} fill="#ffffff" fillOpacity={0.9} />
            </>
          ) : null}

          {/* Render OPEN/SL/TP badge pills above the polylines so curves never slice across badge text. */}
          {(() => {
            const placedBadges: Array<{ side: 'left' | 'right'; y: number; width: number }> = [];
            return overlayLevels.map((lvl) => {
              const badgeW = lvl.label.length > 2 ? 32 : 22;
              const preferredSide: 'left' | 'right' = lvl.y < 32 ? 'right' : 'left';
              const leftClash = placedBadges.find(
                (badge) => badge.side === 'left' && Math.abs(badge.y - lvl.y) < 16,
              );
              const rightClash = placedBadges.find(
                (badge) => badge.side === 'right' && Math.abs(badge.y - lvl.y) < 16,
              );

              let side: 'left' | 'right' = preferredSide;
              let badgeX = side === 'right' ? Math.max(6, plotWidth - badgeW - 8) : 6;
              if (preferredSide === 'left' && leftClash) {
                if (!rightClash) {
                  side = 'right';
                  badgeX = Math.max(6, plotWidth - badgeW - 8);
                } else {
                  side = 'left';
                  badgeX = Math.min(plotWidth - badgeW - 8, 6 + leftClash.width + 4);
                }
              } else if (preferredSide === 'right' && rightClash) {
                if (!leftClash && lvl.y >= 32) {
                  side = 'left';
                  badgeX = 6;
                } else {
                  side = 'right';
                  badgeX = Math.max(6, plotWidth - badgeW - 8 - rightClash.width - 4);
                }
              }
              placedBadges.push({ side, y: lvl.y, width: badgeW });

              return (
                <G key={`badge-${lvl.key}`}>
                  <Rect
                    x={badgeX}
                    y={lvl.y - 8}
                    width={badgeW}
                    height={16}
                    rx={4.5}
                    fill={lvl.bg}
                    stroke={lvl.color}
                    strokeOpacity={lvl.key === 'open' ? 0.7 : 0.85}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={badgeX + badgeW / 2}
                    y={lvl.y + 3.5}
                    fontSize={FONT_SIZE.nano}
                    fontWeight={FONT_WEIGHT.semibold}
                    fontFamily={FONT_FAMILY.mono}
                    fill={lvl.color}
                    textAnchor="middle"
                  >
                    {lvl.label}
                  </SvgText>
                </G>
              );
            });
          })()}
        </G>

        {/* Subtle top-left floating glass HUD: live pulse, Ask/Bid legend, and window H/L range. */}
        {plotWidth >= 140 ? (
          <G>
            <Rect
              x={8}
              y={8}
              width={hudPillWidth}
              height={18}
              rx={6}
              fill={hudBg}
              stroke={palette.chartBorder}
              strokeOpacity={0.9}
              strokeWidth={0.75}
            />
            <Circle cx={16} cy={17} r={4.5} fill={hudLiveDot} fillOpacity={0.18} />
            <Circle cx={16} cy={17} r={2.4} fill={hudLiveDot} />
            <SvgText
              x={21}
              y={20}
              fontSize={FONT_SIZE.nano}
              fontWeight={FONT_WEIGHT.semibold}
              fontFamily={FONT_FAMILY.mono}
              fill={hudText}
            >
              LIVE
            </SvgText>
            <Circle cx={47} cy={17} r={2.2} fill={palette.askColor} />
            <SvgText
              x={52}
              y={20}
              fontSize={FONT_SIZE.nano}
              fontWeight={FONT_WEIGHT.semibold}
              fontFamily={FONT_FAMILY.mono}
              fill={hudText}
            >
              ASK
            </SvgText>
            <Circle cx={74} cy={17} r={2.2} fill={palette.bidColor} />
            <SvgText
              x={79}
              y={20}
              fontSize={FONT_SIZE.nano}
              fontWeight={FONT_WEIGHT.semibold}
              fontFamily={FONT_FAMILY.mono}
              fill={hudText}
            >
              BID
            </SvgText>
            {showHudRange && hudRangeText ? (
              <>
                <Line
                  x1={102}
                  y1={12.5}
                  x2={102}
                  y2={21.5}
                  stroke={palette.chartBorder}
                  strokeOpacity={0.7}
                  strokeWidth={1}
                />
                <SvgText
                  x={108}
                  y={20}
                  fontSize={FONT_SIZE.nano}
                  fontFamily={FONT_FAMILY.mono}
                  fill={palette.chartAxisText}
                >
                  {hudRangeText}
                </SvgText>
              </>
            ) : null}
          </G>
        ) : null}

        {/* Axis divider lines between the plot and its labels. */}
        <Line
          x1={plotWidth}
          y1={0}
          x2={plotWidth}
          y2={height}
          stroke={palette.chartBorder}
          strokeWidth={1}
        />
        <Line
          x1={0}
          y1={plotBottom}
          x2={width}
          y2={plotBottom}
          stroke={palette.chartBorder}
          strokeWidth={1}
        />

        {/* Static right-axis price labels + 3px axis tick notches, hidden behind live tags. */}
        {axisLabels.map(({ fraction, labelY, labelPrice }) => {
          if (
            showPriceLines
            && lastSample
            && (Math.abs(labelY - askTagY) <= 20 || Math.abs(labelY - bidTagY) <= 20)
          ) {
            return null;
          }
          return (
            <G key={`axis-${fraction}`}>
              <Line
                x1={plotWidth}
                y1={labelY}
                x2={plotWidth + 3}
                y2={labelY}
                stroke={palette.chartBorder}
                strokeWidth={1}
              />
              <SvgText
                x={width - 5}
                y={labelY + 3.5}
                fontSize={FONT_SIZE.micro}
                fontFamily={FONT_FAMILY.mono}
                fill={palette.chartAxisText}
                textAnchor="end"
              >
                {formatPriceWithDigits(labelPrice, digits)}
              </SvgText>
            </G>
          );
        })}

        {/* Filled ask and bid price tags on the right axis. */}
        {showPriceLines && lastSample ? (
          <>
            {askNeedsLeader ? (
              <Line
                x1={plotWidth}
                y1={askY}
                x2={tagX}
                y2={askTagY}
                stroke={palette.askColor}
                strokeOpacity={0.58}
                strokeDasharray="2 3"
                strokeWidth={1}
              />
            ) : null}
            {bidNeedsLeader ? (
              <Line
                x1={plotWidth}
                y1={bidY}
                x2={tagX}
                y2={bidTagY}
                stroke={palette.bidColor}
                strokeOpacity={0.58}
                strokeDasharray="2 3"
                strokeWidth={1}
              />
            ) : null}

            <Polygon
              points={`${plotWidth},${askTagY} ${tagX + 0.5},${askTagY - 4} ${tagX + 0.5},${askTagY + 4}`}
              fill={palette.askColor}
            />
            <Rect
              x={tagX}
              y={askTagY - TAG_HEIGHT / 2}
              width={tagWidth}
              height={TAG_HEIGHT}
              rx={4}
              fill={palette.askColor}
            />
            <SvgText
              x={tagX + tagWidth / 2}
              y={askTagY + 3.5}
              fontSize={FONT_SIZE.micro}
              fontWeight={FONT_WEIGHT.semibold}
              fontFamily={FONT_FAMILY.mono}
              fill="#ffffff"
              textAnchor="middle"
            >
              {formatPriceWithDigits(lastSample.ask, digits)}
            </SvgText>

            <Polygon
              points={`${plotWidth},${bidTagY} ${tagX + 0.5},${bidTagY - 4} ${tagX + 0.5},${bidTagY + 4}`}
              fill={palette.bidColor}
            />
            <Rect
              x={tagX}
              y={bidTagY - TAG_HEIGHT / 2}
              width={tagWidth}
              height={TAG_HEIGHT}
              rx={4}
              fill={palette.bidColor}
            />
            <SvgText
              x={tagX + tagWidth / 2}
              y={bidTagY + 3.5}
              fontSize={FONT_SIZE.micro}
              fontWeight={FONT_WEIGHT.semibold}
              fontFamily={FONT_FAMILY.mono}
              fill="#ffffff"
              textAnchor="middle"
            >
              {formatPriceWithDigits(lastSample.bid, digits)}
            </SvgText>
          </>
        ) : null}

        {/* Bottom time axis tick notches and HH:MM:SS labels. */}
        <Line x1={8} y1={plotBottom} x2={8} y2={plotBottom + 3} stroke={palette.chartBorder} strokeWidth={1} />
        <SvgText
          x={6}
          y={plotBottom + 15}
          fontSize={FONT_SIZE.micro}
          fontFamily={FONT_FAMILY.mono}
          fill={palette.chartAxisText}
          textAnchor="start"
        >
          {startLabel}
        </SvgText>
        {showMidTimeLabel ? (
          <>
            <Line
              x1={plotWidth / 2}
              y1={plotBottom}
              x2={plotWidth / 2}
              y2={plotBottom + 3}
              stroke={palette.chartBorder}
              strokeWidth={1}
            />
            <SvgText
              x={plotWidth / 2}
              y={plotBottom + 15}
              fontSize={FONT_SIZE.micro}
              fontFamily={FONT_FAMILY.mono}
              fill={palette.chartAxisText}
              textAnchor="middle"
            >
              {midLabel}
            </SvgText>
          </>
        ) : null}
        <Line
          x1={plotWidth - 8}
          y1={plotBottom}
          x2={plotWidth - 8}
          y2={plotBottom + 3}
          stroke={palette.chartBorder}
          strokeWidth={1}
        />
        <SvgText
          x={plotWidth - 5}
          y={plotBottom + 15}
          fontSize={FONT_SIZE.micro}
          fontFamily={FONT_FAMILY.mono}
          fill={palette.chartAxisText}
          textAnchor="end"
        >
          {endLabel}
        </SvgText>

        {/* Subtle bottom-right axis intersection label ("TICK"). */}
        <SvgText
          x={plotWidth + RIGHT_AXIS_WIDTH / 2}
          y={plotBottom + 15}
          fontSize={FONT_SIZE.nano}
          fontWeight={FONT_WEIGHT.medium}
          fontFamily={FONT_FAMILY.mono}
          fill={palette.chartAxisText}
          fillOpacity={0.65}
          textAnchor="middle"
        >
          TICK
        </SvgText>
      </Svg>
    </View>
  );
});
