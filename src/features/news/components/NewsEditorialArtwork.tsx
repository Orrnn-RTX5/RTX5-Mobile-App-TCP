import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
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
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../../ui/theme/typography';
import {
  buildNewsChartGeometry,
  buildNewsChartTimeTicks,
  formatNewsChartChangePct,
  formatNewsChartPrice,
  inferNewsChartDecimals,
  inferNewsChartWindowLabel,
} from '../newsChartGeometry';
import type { NewsChartSeries } from '../newsMarketChart';

export interface NewsEditorialArtworkProps {
  itemId: number;
  series: NewsChartSeries | null;
  categoryLabel: string;
  isImportant: boolean;
  isDark: boolean;
  variant: 'hero' | 'thumb' | 'reader';
}

const THUMB_WIDTH = 108;
const THUMB_HEIGHT = 80;
const THUMB_HEADER_HEIGHT = 36;
const THUMB_PLOT_HEIGHT = THUMB_HEIGHT - THUMB_HEADER_HEIGHT;

const HERO_PLOT_HEIGHT = 104;
const READER_PLOT_HEIGHT = 78;
const AXIS_RAIL_WIDTH = 58;
const DEFAULT_WIDE_PLOT_WIDTH = 284;
const LAST_TAG_HEIGHT = 16;
const AXIS_LABEL_HEIGHT = 12;
const AXIS_COLLISION_PX = 14;

interface ChartTheme {
  surfaceColors: readonly [string, string];
  cardShadowBg: string;
  strokeColor: string;
  pillBg: string;
  pillText: string;
  lastTagBg: string;
  lastTagText: string;
  candleUpBody: string;
  candleUpWick: string;
  candleDownBody: string;
  candleDownWick: string;
  volUpColor: string;
  volDownColor: string;
  tickerColor: string;
  secondaryColor: string;
  axisTextColor: string;
  gridColor: string;
  dividerColor: string;
  baselineColor: string;
  borderColor: string;
  chipBg: string;
  chipText: string;
  dotCoreColor: string;
  areaTopOpacity: number;
  areaMidOpacity: number;
}

const GRADIENT_START = { x: 0, y: 0 } as const;
const GRADIENT_END = { x: 0, y: 1 } as const;

const CHART_THEME_DARK_POS: ChartTheme = Object.freeze({
  surfaceColors: ['#1A1E26', '#14171E'] as const,
  cardShadowBg: '#1A1E26',
  strokeColor: '#34D399',
  pillBg: 'rgba(52, 211, 153, 0.14)',
  pillText: '#6EE7B7',
  lastTagBg: '#059669',
  lastTagText: '#FFFFFF',
  candleUpBody: 'rgba(52, 211, 153, 0.25)',
  candleUpWick: 'rgba(52, 211, 153, 0.36)',
  candleDownBody: 'rgba(248, 113, 113, 0.23)',
  candleDownWick: 'rgba(248, 113, 113, 0.34)',
  volUpColor: 'rgba(52, 211, 153, 0.20)',
  volDownColor: 'rgba(248, 113, 113, 0.18)',
  tickerColor: '#F1F5F9',
  secondaryColor: '#94A3B8',
  axisTextColor: '#64748B',
  gridColor: 'rgba(255, 255, 255, 0.055)',
  dividerColor: 'rgba(255, 255, 255, 0.07)',
  baselineColor: 'rgba(255, 255, 255, 0.22)',
  borderColor: 'rgba(255, 255, 255, 0.09)',
  chipBg: 'rgba(255, 255, 255, 0.08)',
  chipText: '#CBD5E1',
  dotCoreColor: '#14171E',
  areaTopOpacity: 0.24,
  areaMidOpacity: 0.06,
});

const CHART_THEME_DARK_NEG: ChartTheme = Object.freeze({
  ...CHART_THEME_DARK_POS,
  strokeColor: '#F87171',
  pillBg: 'rgba(248, 113, 113, 0.14)',
  pillText: '#FCA5A5',
  lastTagBg: '#DC2626',
});

const CHART_THEME_LIGHT_POS: ChartTheme = Object.freeze({
  surfaceColors: ['#FFFFFF', '#F8FAFC'] as const,
  cardShadowBg: '#FFFFFF',
  strokeColor: '#059669',
  pillBg: 'rgba(5, 150, 105, 0.10)',
  pillText: '#047857',
  lastTagBg: '#059669',
  lastTagText: '#FFFFFF',
  candleUpBody: 'rgba(5, 150, 105, 0.23)',
  candleUpWick: 'rgba(5, 150, 105, 0.34)',
  candleDownBody: 'rgba(220, 38, 38, 0.21)',
  candleDownWick: 'rgba(220, 38, 38, 0.32)',
  volUpColor: 'rgba(5, 150, 105, 0.16)',
  volDownColor: 'rgba(220, 38, 38, 0.14)',
  tickerColor: '#0F172A',
  secondaryColor: '#64748B',
  axisTextColor: '#94A3B8',
  gridColor: 'rgba(15, 23, 42, 0.055)',
  dividerColor: 'rgba(15, 23, 42, 0.07)',
  baselineColor: 'rgba(15, 23, 42, 0.20)',
  borderColor: 'rgba(15, 23, 42, 0.09)',
  chipBg: '#F1F5F9',
  chipText: '#475569',
  dotCoreColor: '#FFFFFF',
  areaTopOpacity: 0.18,
  areaMidOpacity: 0.05,
});

const CHART_THEME_LIGHT_NEG: ChartTheme = Object.freeze({
  ...CHART_THEME_LIGHT_POS,
  strokeColor: '#DC2626',
  pillBg: 'rgba(220, 38, 38, 0.09)',
  pillText: '#B91C1C',
  lastTagBg: '#DC2626',
});

function getChartTheme(isDark: boolean, isPositive: boolean): ChartTheme {
  if (isDark) {
    return isPositive ? CHART_THEME_DARK_POS : CHART_THEME_DARK_NEG;
  }
  return isPositive ? CHART_THEME_LIGHT_POS : CHART_THEME_LIGHT_NEG;
}

interface WideMarketChartCardProps {
  areaGradId: string;
  series: NewsChartSeries;
  categoryLabel: string;
  isImportant: boolean;
  isDark: boolean;
  isHero: boolean;
  theme: ChartTheme;
}

/**
 * Full-width institutional market card (`hero` lead story & `reader` banner).
 * Measures its exact SVG plot width via `onLayout` so `viewBox` stays 1:1
 * (crisp circles, uniform strokes, collision-free right-side price rail).
 */
const WideMarketChartCard: React.FC<WideMarketChartCardProps> = memo(
  function WideMarketChartCard({
    areaGradId,
    series,
    categoryLabel,
    isImportant,
    isDark,
    isHero,
    theme,
  }) {
    const { width: windowWidth } = useWindowDimensions();
    const estimatedPlotWidth = Math.max(
      120,
      Math.round((windowWidth || DEFAULT_WIDE_PLOT_WIDTH + AXIS_RAIL_WIDTH + 32) - 34 - AXIS_RAIL_WIDTH),
    );
    const [plotWidth, setPlotWidth] = useState(estimatedPlotWidth);

    const handlePlotLayout = useCallback((event: LayoutChangeEvent) => {
      const measured = Math.round(event.nativeEvent.layout.width);
      if (measured >= 40) {
        setPlotWidth((prev) => (prev === measured ? prev : measured));
      }
    }, []);

    const plotHeight = isHero ? HERO_PLOT_HEIGHT : READER_PLOT_HEIGHT;
    const computed = useMemo(() => {
      const chart = buildNewsChartGeometry(series.candles, {
        width: plotWidth,
        height: plotHeight,
        padLeft: 10,
        padRight: 10,
        padTop: isHero ? 12 : 10,
        padBottom: isHero ? 12 : 10,
        volumeBandHeight: isHero ? 13 : 9,
        volumeGap: isHero ? 6 : 4,
        splineTension: 0.78,
      });
      const decimals = inferNewsChartDecimals(series.candles);
      const lastPriceLabel = formatNewsChartPrice(chart.lastClose, decimals);
      const highPriceLabel = formatNewsChartPrice(chart.maxPrice, decimals);
      const midPriceLabel = formatNewsChartPrice(chart.midPrice, decimals);
      const lowPriceLabel = formatNewsChartPrice(chart.minPrice, decimals);
      const windowLabel = inferNewsChartWindowLabel(series.candles);
      const timeTicks = isHero ? buildNewsChartTimeTicks(series.candles, 4) : [];
      const candleBodyW = Number(
        Math.max(2.2, Math.min(isHero ? 5.2 : 4.2, chart.slotWidth * 0.42)).toFixed(2),
      );
      const volBarW = Number(
        Math.max(2.2, Math.min(isHero ? 5.8 : 4.6, chart.slotWidth * 0.48)).toFixed(2),
      );
      return {
        chart,
        lastPriceLabel,
        highPriceLabel,
        midPriceLabel,
        lowPriceLabel,
        windowLabel,
        timeTicks,
        candleBodyW,
        volBarW,
      };
    }, [series.candles, plotWidth, plotHeight, isHero]);

    const {
      chart,
      lastPriceLabel,
      highPriceLabel,
      midPriceLabel,
      lowPriceLabel,
      windowLabel,
      timeTicks,
      candleBodyW,
      volBarW,
    } = computed;
    const changeLabel = formatNewsChartChangePct(series.changePct);

    const roundedPct =
      series.changePct !== null && Number.isFinite(series.changePct)
        ? Math.abs(series.changePct) < 0.005
          ? 0
          : series.changePct
        : null;
    const caretName =
      roundedPct === null || roundedPct === 0
        ? null
        : roundedPct > 0
          ? 'caret-up'
          : 'caret-down';

    // Clamp floating last-price pill cleanly inside the right price rail
    const pillTop = Math.max(
      2,
      Math.min(plotHeight - LAST_TAG_HEIGHT - 2, Math.round(chart.endY - LAST_TAG_HEIGHT / 2)),
    );
    const pillCenterY = pillTop + LAST_TAG_HEIGHT / 2;

    const rawTicks = chart.isFlat
      ? []
      : isHero
        ? [
            { key: 'high', y: chart.highY, label: highPriceLabel },
            { key: 'mid', y: chart.midY, label: midPriceLabel },
            { key: 'low', y: chart.lowY, label: lowPriceLabel },
          ]
        : [
            { key: 'high', y: chart.highY, label: highPriceLabel },
            { key: 'low', y: chart.lowY, label: lowPriceLabel },
          ];

    const visibleAxisTicks = rawTicks.filter(
      (tick) => Math.abs(tick.y - pillCenterY) >= AXIS_COLLISION_PX,
    );

    const gridYs = chart.isFlat
      ? [plotHeight / 2]
      : isHero
        ? [chart.highY, chart.midY, chart.lowY]
        : [chart.highY, chart.lowY];

    return (
      <View
        accessible={false}
        pointerEvents="none"
        style={[
          isHero ? styles.heroShadowWrap : styles.readerShadowWrap,
          !isDark && styles.lightCardShadow,
          { backgroundColor: theme.cardShadowBg },
        ]}
      >
        <View
          style={[
            isHero ? styles.heroCardInner : styles.readerCardInner,
            { borderColor: theme.borderColor },
          ]}
        >
          <LinearGradient
            colors={theme.surfaceColors}
            start={GRADIENT_START}
            end={GRADIENT_END}
            style={StyleSheet.absoluteFill}
          />

          {/* Structured Header Strip (zero overlap over chart plot) */}
          {isHero ? (
            <View
              style={[
                styles.heroHeader,
                { borderBottomColor: theme.dividerColor },
              ]}
            >
              <View style={styles.heroHeaderTopRow}>
                <View style={styles.symbolGroup}>
                  <Text
                    numberOfLines={1}
                    style={[styles.heroSymbol, { color: theme.tickerColor }]}
                  >
                    {series.symbol}
                  </Text>
                  {windowLabel ? (
                    <View
                      style={[styles.windowChip, { backgroundColor: theme.chipBg }]}
                    >
                      <Text
                        style={[styles.windowChipText, { color: theme.chipText }]}
                      >
                        {windowLabel}
                      </Text>
                    </View>
                  ) : null}
                  {categoryLabel ? (
                    <Text
                      numberOfLines={1}
                      style={[styles.categoryText, { color: theme.secondaryColor }]}
                    >
                      · {categoryLabel}
                    </Text>
                  ) : null}
                </View>

                {isImportant ? (
                  <View
                    style={[
                      styles.alertPill,
                      {
                        backgroundColor: isDark
                          ? 'rgba(251, 191, 36, 0.14)'
                          : 'rgba(217, 119, 6, 0.10)',
                        borderColor: isDark
                          ? 'rgba(251, 191, 36, 0.30)'
                          : 'rgba(217, 119, 6, 0.24)',
                      },
                    ]}
                  >
                    <Ionicons
                      name="star"
                      size={9}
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

              <View style={styles.heroHeaderBottomRow}>
                <View style={styles.priceGroup}>
                  <Text
                    numberOfLines={1}
                    style={[styles.heroLastPrice, { color: theme.tickerColor }]}
                  >
                    {lastPriceLabel}
                  </Text>
                  {changeLabel ? (
                    <View
                      style={[styles.changePill, { backgroundColor: theme.pillBg }]}
                    >
                      {caretName ? (
                        <Ionicons
                          name={caretName}
                          size={9}
                          color={theme.pillText}
                        />
                      ) : null}
                      <Text
                        style={[styles.changePillText, { color: theme.pillText }]}
                      >
                        {changeLabel}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {!chart.isFlat ? (
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                    style={[styles.rangeSummary, { color: theme.axisTextColor }]}
                  >
                    H{' '}
                    <Text style={[styles.rangeValue, { color: theme.secondaryColor }]}>
                      {highPriceLabel}
                    </Text>
                    {'  '}L{' '}
                    <Text style={[styles.rangeValue, { color: theme.secondaryColor }]}>
                      {lowPriceLabel}
                    </Text>
                  </Text>
                ) : null}
              </View>
            </View>
          ) : (
            <View
              style={[
                styles.readerHeader,
                { borderBottomColor: theme.dividerColor },
              ]}
            >
              <View style={styles.symbolGroup}>
                <Text
                  numberOfLines={1}
                  style={[styles.readerSymbol, { color: theme.tickerColor }]}
                >
                  {series.symbol}
                </Text>
                {windowLabel ? (
                  <View
                    style={[styles.windowChip, { backgroundColor: theme.chipBg }]}
                  >
                    <Text
                      style={[styles.windowChipText, { color: theme.chipText }]}
                    >
                      {windowLabel}
                    </Text>
                  </View>
                ) : null}
                <Text
                  numberOfLines={1}
                  style={[styles.readerLastPrice, { color: theme.tickerColor }]}
                >
                  {lastPriceLabel}
                </Text>
              </View>

              {changeLabel ? (
                <View
                  style={[styles.changePill, { backgroundColor: theme.pillBg }]}
                >
                  {caretName ? (
                    <Ionicons name={caretName} size={9} color={theme.pillText} />
                  ) : null}
                  <Text
                    style={[styles.changePillText, { color: theme.pillText }]}
                  >
                    {changeLabel}
                  </Text>
                </View>
              ) : null}
            </View>
          )}

          {/* Plot Canvas + Right-Side Price Scale Rail */}
          <View style={[styles.plotRow, { height: plotHeight }]}>
            <View
              style={styles.svgCanvasWrap}
              onLayout={handlePlotLayout}
            >
              <Svg
                width="100%"
                height={plotHeight}
                viewBox={`0 0 ${plotWidth} ${plotHeight}`}
              >
                {/* Skip the SVG gradient on Android so a card never stacks
                    two gradient shaders; the area fill uses a solid tint. */}
                {Platform.OS !== 'android' ? (
                  <Defs>
                    <SvgLinearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
                      <Stop
                        offset="0%"
                        stopColor={theme.strokeColor}
                        stopOpacity={theme.areaTopOpacity}
                      />
                      <Stop
                        offset="64%"
                        stopColor={theme.strokeColor}
                        stopOpacity={theme.areaMidOpacity}
                      />
                      <Stop
                        offset="100%"
                        stopColor={theme.strokeColor}
                        stopOpacity={0}
                      />
                    </SvgLinearGradient>
                  </Defs>
                ) : null}

                {/* Crisp horizontal gridlines aligned to price rail ticks */}
                {gridYs.map((y, idx) => (
                  <Line
                    key={idx}
                    x1={0}
                    y1={y}
                    x2={plotWidth}
                    y2={y}
                    stroke={theme.gridColor}
                    strokeWidth="0.75"
                  />
                ))}

                {/* Previous-open reference baseline */}
                <Line
                  x1={0}
                  y1={chart.baselineY}
                  x2={plotWidth}
                  y2={chart.baselineY}
                  stroke={theme.baselineColor}
                  strokeWidth="0.8"
                  strokeDasharray="3 3"
                />

                {/* Dedicated bottom directional volume histogram */}
                {chart.hasVolume
                  ? chart.candles.map((c, idx) =>
                      c.volH > 0 ? (
                        <Rect
                          key={`v-${idx}`}
                          x={c.x - volBarW / 2}
                          y={c.volY}
                          width={volBarW}
                          height={c.volH}
                          rx="1"
                          fill={c.isUp ? theme.volUpColor : theme.volDownColor}
                        />
                      ) : null,
                    )
                  : null}

                {/* Smooth vertical area wash under the close curve */}
                {Platform.OS === 'android' ? (
                  <Path d={chart.areaPath} fill={theme.strokeColor} fillOpacity={theme.areaTopOpacity} />
                ) : (
                  <Path d={chart.areaPath} fill={`url(#${areaGradId})`} />
                )}

                {/* Recessed real OHLC candlesticks (wicks + bodies) */}
                {chart.candles.map((c, idx) => (
                  <React.Fragment key={`c-${idx}`}>
                    <Line
                      x1={c.x}
                      y1={c.wickTop}
                      x2={c.x}
                      y2={c.wickBottom}
                      stroke={c.isUp ? theme.candleUpWick : theme.candleDownWick}
                      strokeWidth="0.85"
                    />
                    <Rect
                      x={c.x - candleBodyW / 2}
                      y={c.bodyY}
                      width={candleBodyW}
                      height={c.bodyH}
                      rx="0.9"
                      fill={c.isUp ? theme.candleUpBody : theme.candleDownBody}
                    />
                  </React.Fragment>
                ))}

                {/* Live-price dashed horizontal guide into the right axis pill */}
                <Line
                  x1={chart.endX}
                  y1={chart.endY}
                  x2={plotWidth}
                  y2={chart.endY}
                  stroke={theme.strokeColor}
                  strokeOpacity={0.5}
                  strokeWidth="0.85"
                  strokeDasharray="2 2.5"
                />

                {/* Subtle luminous glow behind curve in dark mode */}
                {isDark ? (
                  <Path
                    d={chart.linePath}
                    fill="none"
                    stroke={theme.strokeColor}
                    strokeOpacity={0.16}
                    strokeWidth={isHero ? '4.5' : '3.8'}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : null}

                {/* Primary monotone cubic close curve */}
                <Path
                  d={chart.linePath}
                  fill="none"
                  stroke={theme.strokeColor}
                  strokeWidth={isHero ? '1.85' : '1.55'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Crisp circular terminal price marker */}
                <Circle
                  cx={chart.endX}
                  cy={chart.endY}
                  r={isHero ? '6.2' : '5'}
                  fill={theme.strokeColor}
                  fillOpacity={0.18}
                />
                <Circle
                  cx={chart.endX}
                  cy={chart.endY}
                  r={isHero ? '3' : '2.4'}
                  fill={theme.strokeColor}
                />
                <Circle
                  cx={chart.endX}
                  cy={chart.endY}
                  r={isHero ? '1.2' : '0.95'}
                  fill={theme.dotCoreColor}
                />
              </Svg>
            </View>

            {/* Right Price Axis Rail */}
            <View
              style={[
                styles.axisRail,
                {
                  height: plotHeight,
                  borderLeftColor: theme.dividerColor,
                },
              ]}
            >
              {visibleAxisTicks.map((tick) => {
                const top = Math.max(
                  1,
                  Math.min(
                    plotHeight - AXIS_LABEL_HEIGHT - 1,
                    Math.round(tick.y - AXIS_LABEL_HEIGHT / 2),
                  ),
                );
                return (
                  <Text
                    key={tick.key}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    maxFontSizeMultiplier={1.15}
                    style={[
                      styles.axisTickText,
                      { top, color: theme.axisTextColor },
                    ]}
                  >
                    {tick.label}
                  </Text>
                );
              })}

              <View
                style={[
                  styles.lastPriceTag,
                  { top: pillTop, backgroundColor: theme.lastTagBg },
                ]}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                  maxFontSizeMultiplier={1.15}
                  style={[styles.lastPriceTagText, { color: theme.lastTagText }]}
                >
                  {lastPriceLabel}
                </Text>
              </View>
            </View>
          </View>

          {/* Subtle Real Session Time Axis (Hero only) */}
          {isHero && timeTicks.length >= 2 ? (
            <View
              style={[
                styles.timeAxisRow,
                { borderTopColor: theme.dividerColor },
              ]}
            >
              {timeTicks.map((tick, idx) => (
                <Text
                  key={`${tick.label}-${idx}`}
                  numberOfLines={1}
                  style={[styles.timeAxisText, { color: theme.axisTextColor }]}
                >
                  {tick.label}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    );
  },
);

const ThumbMarketChartCard: React.FC<{
  areaGradId: string;
  series: NewsChartSeries;
  isDark: boolean;
  theme: ChartTheme;
}> = memo(function ThumbMarketChartCard({ areaGradId, series, isDark, theme }) {
  const { chart, lastPriceLabel } = useMemo(() => {
    const built = buildNewsChartGeometry(series.candles, {
      width: THUMB_WIDTH,
      height: THUMB_PLOT_HEIGHT,
      padLeft: 3,
      padRight: 8,
      padTop: 5,
      padBottom: 7,
      splineTension: 0.78,
      scaleByCloseOnly: true,
    });
    const decimals = inferNewsChartDecimals(series.candles);
    return {
      chart: built,
      lastPriceLabel: formatNewsChartPrice(built.lastClose, decimals),
    };
  }, [series.candles]);

  const changeLabel = formatNewsChartChangePct(series.changePct);

  return (
    <View
      accessible={false}
      pointerEvents="none"
      style={[
        styles.thumbShadowWrap,
        !isDark && styles.lightThumbShadow,
        { backgroundColor: theme.cardShadowBg },
      ]}
    >
      <View
        style={[
          styles.thumbCardInner,
          { borderColor: theme.borderColor },
        ]}
      >
        <LinearGradient
          colors={theme.surfaceColors}
          start={GRADIENT_START}
          end={GRADIENT_END}
          style={StyleSheet.absoluteFill}
        />

        <View style={styles.thumbHeader}>
          <View style={styles.thumbTopRow}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              maxFontSizeMultiplier={1.15}
              style={[styles.thumbTicker, { color: theme.tickerColor }]}
            >
              {series.symbol}
            </Text>
            {changeLabel ? (
              <View
                style={[
                  styles.thumbChangePill,
                  { backgroundColor: theme.pillBg },
                ]}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.15}
                  style={[
                    styles.thumbChangeText,
                    { color: theme.pillText },
                  ]}
                >
                  {changeLabel}
                </Text>
              </View>
            ) : null}
          </View>

          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.82}
            maxFontSizeMultiplier={1.15}
            style={[styles.thumbPrice, { color: theme.secondaryColor }]}
          >
            {lastPriceLabel}
          </Text>
        </View>

        <View style={styles.thumbSparkWrap}>
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${THUMB_WIDTH} ${THUMB_PLOT_HEIGHT}`}
          >
            {/* Skip the SVG gradient on Android so a card never stacks
                two gradient shaders; the area fill uses a solid tint. */}
            {Platform.OS !== 'android' ? (
              <Defs>
                <SvgLinearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
                  <Stop
                    offset="0%"
                    stopColor={theme.strokeColor}
                    stopOpacity={isDark ? 0.28 : 0.22}
                  />
                  <Stop
                    offset="68%"
                    stopColor={theme.strokeColor}
                    stopOpacity={isDark ? 0.07 : 0.05}
                  />
                  <Stop
                    offset="100%"
                    stopColor={theme.strokeColor}
                    stopOpacity={0}
                  />
                </SvgLinearGradient>
              </Defs>
            ) : null}

            {/* Open-level reference baseline */}
            <Line
              x1={2}
              y1={chart.baselineY}
              x2={THUMB_WIDTH - 2}
              y2={chart.baselineY}
              stroke={theme.baselineColor}
              strokeWidth="0.7"
              strokeDasharray="2 2.5"
            />

            {/* Smooth directional area fill */}
            {Platform.OS === 'android' ? (
              <Path d={chart.areaPath} fill={theme.strokeColor} fillOpacity={isDark ? 0.28 : 0.22} />
            ) : (
              <Path d={chart.areaPath} fill={`url(#${areaGradId})`} />
            )}

            {/* Subtle dark-mode glow */}
            {isDark ? (
              <Path
                d={chart.linePath}
                fill="none"
                stroke={theme.strokeColor}
                strokeOpacity={0.18}
                strokeWidth="3.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}

            {/* Clean monotone sparkline curve */}
            <Path
              d={chart.linePath}
              fill="none"
              stroke={theme.strokeColor}
              strokeWidth="1.55"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Exact circular endpoint dot */}
            <Circle
              cx={chart.endX}
              cy={chart.endY}
              r="4.2"
              fill={theme.strokeColor}
              fillOpacity={0.2}
            />
            <Circle
              cx={chart.endX}
              cy={chart.endY}
              r="2.0"
              fill={theme.strokeColor}
            />
            <Circle
              cx={chart.endX}
              cy={chart.endY}
              r="0.8"
              fill={theme.dotCoreColor}
            />
          </Svg>
        </View>
      </View>
    </View>
  );
});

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

    const theme = getChartTheme(isDark, series.isPositive);
    const safeId = Math.abs(itemId || 0);
    const safeSymKey = series.symbol.replace(/[^A-Za-z0-9]/g, '');
    const areaGradId = `news-live-${variant}-${safeSymKey}-${safeId}-${isDark ? 'd' : 'l'}`;

    if (variant === 'thumb') {
      return (
        <ThumbMarketChartCard
          areaGradId={areaGradId}
          series={series}
          isDark={isDark}
          theme={theme}
        />
      );
    }

    return (
      <WideMarketChartCard
        areaGradId={areaGradId}
        series={series}
        categoryLabel={categoryLabel}
        isImportant={isImportant}
        isDark={isDark}
        isHero={variant === 'hero'}
        theme={theme}
      />
    );
  },
);

const styles = StyleSheet.create({
  lightCardShadow: {
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  lightThumbShadow: {
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },

  // Hero & Reader Wide Cards
  heroShadowWrap: {
    borderRadius: 16,
  },
  heroCardInner: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  readerShadowWrap: {
    borderRadius: 14,
    marginBottom: 16,
  },
  readerCardInner: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  heroHeader: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  heroHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroHeaderBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    gap: 8,
  },
  readerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  symbolGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  heroSymbol: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.caps,
    ...TEXT_METRICS,
  },
  readerSymbol: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.caps,
    ...TEXT_METRICS,
  },
  windowChip: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    flexShrink: 0,
  },
  windowChipText: {
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: LETTER_SPACING.badge,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  categoryText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.medium,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  priceGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  heroLastPrice: {
    fontSize: FONT_SIZE.xl,
    lineHeight: LINE_HEIGHT.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.subtle,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  readerLastPrice: {
    fontSize: FONT_SIZE.md,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  changePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    flexShrink: 0,
  },
  changePillText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: LINE_HEIGHT.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  rangeSummary: {
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    flexShrink: 1,
    textAlign: 'right',
    ...TEXT_METRICS,
  },
  rangeValue: {
    fontWeight: FONT_WEIGHT.medium,
  },
  alertPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  alertPillText: {
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: LETTER_SPACING.overline,
    ...TEXT_METRICS,
  },

  // Plot Canvas + Right Price Axis Rail
  plotRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  svgCanvasWrap: {
    flex: 1,
    minWidth: 0,
  },
  axisRail: {
    width: AXIS_RAIL_WIDTH,
    borderLeftWidth: StyleSheet.hairlineWidth,
    position: 'relative',
    flexShrink: 0,
  },
  axisTickText: {
    position: 'absolute',
    left: 4,
    right: 6,
    height: AXIS_LABEL_HEIGHT,
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    textAlign: 'right',
    ...TEXT_METRICS,
  },
  lastPriceTag: {
    position: 'absolute',
    left: 3,
    right: 4,
    height: LAST_TAG_HEIGHT,
    borderRadius: 4,
    paddingHorizontal: 3,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  lastPriceTagText: {
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    textAlign: 'right',
    ...TEXT_METRICS,
  },
  timeAxisRow: {
    minHeight: 20,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 10,
    paddingRight: AXIS_RAIL_WIDTH + 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  timeAxisText: {
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },

  // Right-Side Story Thumbnail Card
  thumbShadowWrap: {
    width: THUMB_WIDTH,
    height: THUMB_HEIGHT,
    borderRadius: 12,
    flexShrink: 0,
  },
  thumbCardInner: {
    flex: 1,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  thumbHeader: {
    height: THUMB_HEADER_HEIGHT,
    paddingHorizontal: 7,
    paddingTop: 6,
    justifyContent: 'flex-start',
  },
  thumbTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
  },
  thumbTicker: {
    fontSize: FONT_SIZE.micro,
    lineHeight: LINE_HEIGHT.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.badge,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
  thumbChangePill: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    flexShrink: 0,
  },
  thumbChangeText: {
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  thumbPrice: {
    fontSize: FONT_SIZE.nano,
    lineHeight: LINE_HEIGHT.nano,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    marginTop: 2,
    ...TEXT_METRICS,
  },
  thumbSparkWrap: {
    flex: 1,
  },
});
