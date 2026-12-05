import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient as SvgLinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import {
  FONT_FAMILY,
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../../ui/theme/typography';
import type { NewsChartCandle, NewsChartSeries } from '../newsMarketChart';

export interface NewsEditorialArtworkProps {
  itemId: number;
  series: NewsChartSeries | null;
  categoryLabel: string;
  isImportant: boolean;
  isDark: boolean;
  variant: 'hero' | 'thumb' | 'reader';
}

interface PlottedCandle {
  x: number;
  bodyY: number;
  bodyH: number;
  wickTop: number;
  wickBottom: number;
  isUp: boolean;
  volY: number;
  volH: number;
}

interface PlottedChartGeometry {
  linePath: string;
  areaPath: string;
  maPath: string;
  baselineY: number;
  endX: number;
  endY: number;
  candles: PlottedCandle[];
}

function buildRealChartGeometry(
  rawCandles: readonly NewsChartCandle[],
  width: number,
  height: number,
  padLeft: number,
  padRight: number,
  padTop: number,
  padBottom: number,
  maxVisibleCandles: number,
): PlottedChartGeometry {
  const candles =
    rawCandles.length > maxVisibleCandles
      ? rawCandles.slice(rawCandles.length - maxVisibleCandles)
      : rawCandles;

  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let maxVol = 0;

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    if (c.volume > maxVol) maxVol = c.volume;
  }

  const rawSpan = maxPrice - minPrice;
  const pricePad = rawSpan > 0 ? rawSpan * 0.08 : Math.max(Math.abs(maxPrice) * 0.001, 1e-6);
  const scaleMin = minPrice - pricePad;
  const scaleMax = maxPrice + pricePad;
  const scaleSpan = Math.max(scaleMax - scaleMin, 1e-9);

  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);
  const n = candles.length;
  const stepX = plotW / Math.max(1, n - 1);

  const toY = (price: number): number =>
    Number((padTop + (1 - (price - scaleMin) / scaleSpan) * plotH).toFixed(2));

  const closePts = candles.map((c, idx) => ({
    x: Number((padLeft + idx * stepX).toFixed(2)),
    y: toY(c.close),
  }));

  const linePath = closePts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const bottomEdge = Number((height - 1).toFixed(2));
  const areaPath = `${linePath} L ${closePts[n - 1].x} ${bottomEdge} L ${closePts[0].x} ${bottomEdge} Z`;

  // Real 3-bar simple moving average computed directly from live closing prices
  const maPath = candles
    .map((_, idx) => {
      const start = Math.max(0, idx - 2);
      let sum = 0;
      for (let j = start; j <= idx; j += 1) {
        sum += candles[j].close;
      }
      const avg = sum / (idx - start + 1);
      return `${idx === 0 ? 'M' : 'L'} ${closePts[idx].x} ${toY(avg)}`;
    })
    .join(' ');

  const volMaxH = Math.max(5, Math.round(height * 0.14));
  const plotted: PlottedCandle[] = candles.map((c, idx) => {
    const openY = toY(c.open);
    const closeY = closePts[idx].y;
    const bodyY = Number(Math.min(openY, closeY).toFixed(2));
    const bodyH = Number(Math.max(1.8, Math.abs(closeY - openY)).toFixed(2));
    const volRatio = maxVol > 0 ? Math.min(1, c.volume / maxVol) : 0;
    const volH = volRatio > 0 ? Number(Math.max(1.5, volMaxH * volRatio).toFixed(2)) : 0;

    return {
      x: closePts[idx].x,
      bodyY,
      bodyH,
      wickTop: toY(c.high),
      wickBottom: toY(c.low),
      isUp: c.close >= c.open,
      volY: Number((height - volH).toFixed(2)),
      volH,
    };
  });

  return {
    linePath,
    areaPath,
    maPath,
    baselineY: toY(candles[0].open),
    endX: closePts[n - 1].x,
    endY: closePts[n - 1].y,
    candles: plotted,
  };
}

function formatChangePct(changePct: number | null): string | null {
  if (changePct === null || !Number.isFinite(changePct)) return null;
  const sign = changePct > 0 ? '+' : '';
  return `${sign}${changePct.toFixed(2)}%`;
}

/**
 * Pure vector live OHLCV market chart for Market News items backed strictly by
 * real broker candles (`GET /api/v2/candles/{symbol}` or live store candles).
 * Returns `null` when no live broker candle series exists (zero fabricated data).
 */
export const NewsEditorialArtwork: React.FC<NewsEditorialArtworkProps> = memo(
  function NewsEditorialArtwork({
    itemId,
    series,
    categoryLabel,
    isImportant,
    isDark,
    variant,
  }) {
    if (!series || series.candles.length < 2) {
      return null;
    }

    const isPositive = series.isPositive;
    const surfaceColors: readonly [string, string] = isDark
      ? ['#151922', '#0F131B']
      : ['#F8FAFC', '#F1F5F9'];
    const strokeColor = isPositive
      ? isDark
        ? '#34D399'
        : '#059669'
      : isDark
        ? '#F87171'
        : '#DC2626';
    const maColor = isPositive
      ? isDark
        ? 'rgba(110, 231, 183, 0.42)'
        : 'rgba(5, 150, 105, 0.34)'
      : isDark
        ? 'rgba(252, 165, 165, 0.42)'
        : 'rgba(220, 38, 38, 0.32)';
    const candleUpColor = isDark
      ? 'rgba(52, 211, 153, 0.38)'
      : 'rgba(5, 150, 105, 0.28)';
    const candleDownColor = isDark
      ? 'rgba(248, 113, 113, 0.36)'
      : 'rgba(220, 38, 38, 0.26)';
    const tickerColor = isDark ? '#F1F5F9' : '#0F172A';
    const subColor = isDark ? 'rgba(148, 163, 184, 0.85)' : 'rgba(71, 85, 105, 0.85)';
    const gridColor = isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.06)';
    const baselineColor = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.15)';
    const volumeColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.07)';
    const borderColor = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.09)';
    const dotCoreColor = isDark ? '#0F131B' : '#FFFFFF';
    const changeLabel = formatChangePct(series.changePct);
    const safeId = Math.abs(itemId || 0);
    const safeSymKey = series.symbol.replace(/[^A-Za-z0-9]/g, '');
    const areaGradId = `news-live-${variant}-${safeSymKey}-${safeId}-${isDark ? 'd' : 'l'}`;

    if (variant === 'thumb') {
      const vbW = 96;
      const vbH = 74;
      const chart = buildRealChartGeometry(series.candles, vbW, vbH, 5, 7, 24, 9, 14);
      const candleBodyW = Math.max(2, Math.min(3.5, (vbW - 14) / Math.max(chart.candles.length * 1.9, 1)));

      return (
        <View
          accessible={false}
          pointerEvents="none"
          style={[styles.thumbRoot, { borderColor }]}
        >
          <LinearGradient
            colors={[surfaceColors[0], surfaceColors[1]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={StyleSheet.absoluteFill}
          />

          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${vbW} ${vbH}`}
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <SvgLinearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={strokeColor} stopOpacity={isDark ? 0.28 : 0.20} />
                <Stop offset="78%" stopColor={strokeColor} stopOpacity={isDark ? 0.05 : 0.03} />
                <Stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
              </SvgLinearGradient>
            </Defs>

            <Line x1="0" y1="27" x2={vbW} y2="27" stroke={gridColor} strokeWidth="0.65" strokeDasharray="2 3" />
            <Line x1="0" y1="45" x2={vbW} y2="45" stroke={gridColor} strokeWidth="0.65" strokeDasharray="2 3" />
            <Line x1="0" y1="62" x2={vbW} y2="62" stroke={gridColor} strokeWidth="0.65" />

            <Line
              x1="4"
              y1={chart.baselineY}
              x2={vbW - 4}
              y2={chart.baselineY}
              stroke={baselineColor}
              strokeWidth="0.7"
              strokeDasharray="2 2"
            />

            {chart.candles.map((c, idx) => {
              const fill = c.isUp ? candleUpColor : candleDownColor;
              return (
                <React.Fragment key={idx}>
                  {c.volH > 0 ? (
                    <Rect
                      x={c.x - candleBodyW / 2}
                      y={c.volY}
                      width={candleBodyW}
                      height={c.volH}
                      rx="0.5"
                      fill={volumeColor}
                    />
                  ) : null}
                  <Line
                    x1={c.x}
                    y1={c.wickTop}
                    x2={c.x}
                    y2={c.wickBottom}
                    stroke={fill}
                    strokeWidth="0.75"
                  />
                  <Rect
                    x={c.x - candleBodyW / 2}
                    y={c.bodyY}
                    width={candleBodyW}
                    height={c.bodyH}
                    rx="0.5"
                    fill={fill}
                  />
                </React.Fragment>
              );
            })}

            <Path d={chart.areaPath} fill={`url(#${areaGradId})`} />
            <Path
              d={chart.linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Circle cx={chart.endX} cy={chart.endY} r="4.2" fill={strokeColor} fillOpacity={0.22} />
            <Circle cx={chart.endX} cy={chart.endY} r="2.1" fill={strokeColor} />
            <Circle cx={chart.endX} cy={chart.endY} r="0.85" fill={dotCoreColor} />
          </Svg>

          <View style={styles.thumbTopRow}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={[styles.thumbTicker, { color: tickerColor }]}
            >
              {series.symbol}
            </Text>
            {changeLabel ? (
              <Text
                numberOfLines={1}
                style={[styles.thumbChange, { color: strokeColor }]}
              >
                {changeLabel}
              </Text>
            ) : null}
          </View>
        </View>
      );
    }

    const isHero = variant === 'hero';
    const vbW = 372;
    const vbH = isHero ? 148 : 84;
    const chart = buildRealChartGeometry(
      series.candles,
      vbW,
      vbH,
      10,
      14,
      isHero ? 42 : 28,
      isHero ? 15 : 10,
      24,
    );
    const candleBodyW = Math.max(3, Math.min(6.4, (vbW - 36) / Math.max(chart.candles.length * 1.9, 1)));

    return (
      <View
        accessible={false}
        pointerEvents="none"
        style={[
          isHero ? styles.heroRoot : styles.readerBannerRoot,
          { borderColor },
        ]}
      >
        <LinearGradient
          colors={[surfaceColors[0], surfaceColors[1]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={StyleSheet.absoluteFill}
        />

        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${vbW} ${vbH}`}
          preserveAspectRatio="none"
          style={StyleSheet.absoluteFill}
        >
          <Defs>
            <SvgLinearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={strokeColor} stopOpacity={isDark ? 0.26 : 0.18} />
              <Stop offset="76%" stopColor={strokeColor} stopOpacity={isDark ? 0.05 : 0.03} />
              <Stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
            </SvgLinearGradient>
          </Defs>

          {isHero ? (
            <>
              <Line x1="0" y1="42" x2={vbW} y2="42" stroke={gridColor} strokeWidth="0.8" strokeDasharray="3 4" />
              <Line x1="0" y1="76" x2={vbW} y2="76" stroke={gridColor} strokeWidth="0.8" strokeDasharray="3 4" />
              <Line x1="0" y1="110" x2={vbW} y2="110" stroke={gridColor} strokeWidth="0.8" strokeDasharray="3 4" />
              <Line x1="93" y1="36" x2="93" y2={vbH} stroke={gridColor} strokeWidth="0.7" />
              <Line x1="186" y1="36" x2="186" y2={vbH} stroke={gridColor} strokeWidth="0.7" />
              <Line x1="279" y1="36" x2="279" y2={vbH} stroke={gridColor} strokeWidth="0.7" />
            </>
          ) : (
            <>
              <Line x1="0" y1="32" x2={vbW} y2="32" stroke={gridColor} strokeWidth="0.75" strokeDasharray="3 4" />
              <Line x1="0" y1="58" x2={vbW} y2="58" stroke={gridColor} strokeWidth="0.75" strokeDasharray="3 4" />
              <Line x1="124" y1="24" x2="124" y2={vbH} stroke={gridColor} strokeWidth="0.65" />
              <Line x1="248" y1="24" x2="248" y2={vbH} stroke={gridColor} strokeWidth="0.65" />
            </>
          )}

          <Line
            x1="8"
            y1={chart.baselineY}
            x2={vbW - 8}
            y2={chart.baselineY}
            stroke={baselineColor}
            strokeWidth="0.85"
            strokeDasharray="3 3"
          />

          {chart.candles.map((c, idx) => {
            const fill = c.isUp ? candleUpColor : candleDownColor;
            return (
              <React.Fragment key={idx}>
                {c.volH > 0 ? (
                  <Rect
                    x={c.x - candleBodyW / 2}
                    y={c.volY}
                    width={candleBodyW}
                    height={c.volH}
                    rx="1"
                    fill={volumeColor}
                  />
                ) : null}
                <Line
                  x1={c.x}
                  y1={c.wickTop}
                  x2={c.x}
                  y2={c.wickBottom}
                  stroke={fill}
                  strokeWidth="1"
                />
                <Rect
                  x={c.x - candleBodyW / 2}
                  y={c.bodyY}
                  width={candleBodyW}
                  height={c.bodyH}
                  rx="1"
                  fill={fill}
                />
              </React.Fragment>
            );
          })}

          {isHero ? (
            <Path
              d={chart.maPath}
              fill="none"
              stroke={maColor}
              strokeWidth="1.15"
              strokeDasharray="3 3"
              strokeLinecap="round"
            />
          ) : null}

          <Path d={chart.areaPath} fill={`url(#${areaGradId})`} />
          <Path
            d={chart.linePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth={isHero ? '1.9' : '1.6'}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          <Circle
            cx={chart.endX}
            cy={chart.endY}
            r={isHero ? '7.5' : '5.5'}
            fill={strokeColor}
            fillOpacity={0.2}
          />
          <Circle
            cx={chart.endX}
            cy={chart.endY}
            r={isHero ? '3.4' : '2.6'}
            fill={strokeColor}
          />
          <Circle
            cx={chart.endX}
            cy={chart.endY}
            r={isHero ? '1.3' : '1'}
            fill={dotCoreColor}
          />
        </Svg>

        {/* Clean live instrument strip */}
        <View style={isHero ? styles.heroHeaderStrip : styles.readerHeaderStrip}>
          <View style={styles.instrumentRow}>
            <View style={[styles.instrumentDot, { backgroundColor: strokeColor }]} />
            <Text style={[styles.instrumentTicker, { color: tickerColor }]}>
              {series.symbol}
            </Text>
            {changeLabel ? (
              <Text style={[styles.instrumentChange, { color: strokeColor }]}>
                {changeLabel}
              </Text>
            ) : null}
            {categoryLabel ? (
              <>
                <Text style={[styles.instrumentSep, { color: subColor }]}>·</Text>
                <Text numberOfLines={1} style={[styles.instrumentDesk, { color: subColor }]}>
                  {categoryLabel}
                </Text>
              </>
            ) : null}
          </View>

          {isHero && isImportant ? (
            <View
              style={[
                styles.alertPill,
                {
                  backgroundColor: isDark
                    ? 'rgba(251, 191, 36, 0.14)'
                    : 'rgba(217, 119, 6, 0.10)',
                  borderColor: isDark
                    ? 'rgba(251, 191, 36, 0.32)'
                    : 'rgba(217, 119, 6, 0.26)',
                },
              ]}
            >
              <Ionicons
                name="star"
                size={10}
                color={isDark ? '#FBBF24' : '#B45309'}
              />
              <Text
                style={[
                  styles.alertPillText,
                  { color: isDark ? '#FDE68A' : '#92400E' },
                ]}
              >
                KEY ALERT
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  thumbRoot: {
    width: 96,
    height: 74,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingTop: 6,
    flexShrink: 0,
  },
  thumbTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  thumbTicker: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.badge,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  thumbChange: {
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    flexShrink: 0,
    ...TEXT_METRICS,
  },
  heroRoot: {
    height: 148,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  heroHeaderStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 11,
    gap: 8,
  },
  readerBannerRoot: {
    height: 84,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    marginBottom: 16,
  },
  readerHeaderStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 9,
    gap: 8,
  },
  instrumentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  instrumentDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  instrumentTicker: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.caps,
    ...TEXT_METRICS,
  },
  instrumentChange: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  instrumentSep: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },
  instrumentDesk: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: LETTER_SPACING.badge,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  alertPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  alertPillText: {
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: LETTER_SPACING.overline,
    ...TEXT_METRICS,
  },
});
