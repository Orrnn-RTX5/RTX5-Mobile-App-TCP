import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { memo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

export interface NewsEditorialArtworkProps {
  itemId: number;
  category: string;
  currency: string;
  source: string;
  isImportant: boolean;
  isDark: boolean;
  variant: 'hero' | 'thumb' | 'reader';
}

interface ArtworkTheme {
  gradientDark: readonly [string, string, string];
  gradientLight: readonly [string, string, string];
  strokeDark: string;
  strokeLight: string;
  fillDark: string;
  fillLight: string;
  textDark: string;
  textLight: string;
  subDark: string;
  subLight: string;
  icon: keyof typeof Ionicons.glyphMap;
  deskLabel: string;
  defaultTicker: string;
}

const ARTWORK_THEMES: Record<string, ArtworkTheme> = {
  forex: {
    gradientDark: ['#13203A', '#1B2F56', '#101A2F'],
    gradientLight: ['#EAF2FF', '#DCEBFF', '#CFE2FF'],
    strokeDark: '#8AB4F8',
    strokeLight: '#1A73E8',
    fillDark: 'rgba(138, 180, 248, 0.16)',
    fillLight: 'rgba(26, 115, 232, 0.12)',
    textDark: '#F1F5F9',
    textLight: '#0F2A5F',
    subDark: 'rgba(191, 219, 254, 0.78)',
    subLight: 'rgba(26, 115, 232, 0.78)',
    icon: 'swap-horizontal',
    deskLabel: 'Foreign Exchange',
    defaultTicker: 'FX',
  },
  gold: {
    gradientDark: ['#2B2111', '#423015', '#1F180D'],
    gradientLight: ['#FFF8E1', '#FEF0C7', '#FDE68A'],
    strokeDark: '#FBBF24',
    strokeLight: '#B45309',
    fillDark: 'rgba(251, 191, 36, 0.17)',
    fillLight: 'rgba(180, 83, 9, 0.12)',
    textDark: '#FEF3C7',
    textLight: '#78350F',
    subDark: 'rgba(253, 230, 138, 0.78)',
    subLight: 'rgba(146, 64, 14, 0.76)',
    icon: 'diamond-outline',
    deskLabel: 'Precious Metals',
    defaultTicker: 'XAU',
  },
  oil: {
    gradientDark: ['#0F2622', '#163D36', '#0C1D1A'],
    gradientLight: ['#E8FAF2', '#D1FAE5', '#B9F4D8'],
    strokeDark: '#34D399',
    strokeLight: '#047857',
    fillDark: 'rgba(52, 211, 153, 0.16)',
    fillLight: 'rgba(4, 120, 87, 0.12)',
    textDark: '#ECFDF5',
    textLight: '#064E3B',
    subDark: 'rgba(167, 243, 208, 0.78)',
    subLight: 'rgba(4, 120, 87, 0.76)',
    icon: 'flame-outline',
    deskLabel: 'Energy & Crude',
    defaultTicker: 'WTI',
  },
  crypto: {
    gradientDark: ['#231936', '#352257', '#181226'],
    gradientLight: ['#F3EEFF', '#E9DDFD', '#DDD6FE'],
    strokeDark: '#C084FC',
    strokeLight: '#7E22CE',
    fillDark: 'rgba(192, 132, 252, 0.16)',
    fillLight: 'rgba(126, 34, 206, 0.11)',
    textDark: '#F5F3FF',
    textLight: '#4C1D95',
    subDark: 'rgba(221, 214, 254, 0.78)',
    subLight: 'rgba(107, 33, 168, 0.76)',
    icon: 'pulse-outline',
    deskLabel: 'Digital Assets',
    defaultTicker: 'BTC',
  },
  market: {
    gradientDark: ['#162133', '#1E3354', '#111927'],
    gradientLight: ['#EAF4FF', '#DBEAFE', '#CBE3FF'],
    strokeDark: '#60A5FA',
    strokeLight: '#0369A1',
    fillDark: 'rgba(96, 165, 250, 0.16)',
    fillLight: 'rgba(3, 105, 161, 0.11)',
    textDark: '#F1F5F9',
    textLight: '#0C4A6E',
    subDark: 'rgba(186, 230, 253, 0.78)',
    subLight: 'rgba(3, 105, 161, 0.76)',
    icon: 'trending-up',
    deskLabel: 'Global Markets',
    defaultTicker: 'MKT',
  },
};

const HERO_CURVES: readonly { line: string; area: string; dotX: number; dotY: number }[] = [
  {
    line: 'M 0 112 C 42 104, 68 82, 104 88 C 142 94, 174 52, 218 58 C 254 63, 286 30, 326 36 C 344 39, 356 26, 372 22',
    area: 'M 0 112 C 42 104, 68 82, 104 88 C 142 94, 174 52, 218 58 C 254 63, 286 30, 326 36 C 344 39, 356 26, 372 22 L 372 152 L 0 152 Z',
    dotX: 326,
    dotY: 36,
  },
  {
    line: 'M 0 96 C 48 110, 84 68, 128 74 C 168 80, 198 100, 240 64 C 276 34, 314 54, 372 30',
    area: 'M 0 96 C 48 110, 84 68, 128 74 C 168 80, 198 100, 240 64 C 276 34, 314 54, 372 30 L 372 152 L 0 152 Z',
    dotX: 282,
    dotY: 44,
  },
  {
    line: 'M 0 118 C 36 92, 74 98, 114 70 C 154 42, 196 66, 238 48 C 282 28, 322 42, 372 18',
    area: 'M 0 118 C 36 92, 74 98, 114 70 C 154 42, 196 66, 238 48 C 282 28, 322 42, 372 18 L 372 152 L 0 152 Z',
    dotX: 314,
    dotY: 36,
  },
];

const THUMB_CURVES: readonly { line: string; area: string; dotX: number; dotY: number }[] = [
  {
    line: 'M 0 60 C 16 56, 24 44, 38 47 C 52 50, 62 28, 82 24',
    area: 'M 0 60 C 16 56, 24 44, 38 47 C 52 50, 62 28, 82 24 L 82 82 L 0 82 Z',
    dotX: 66,
    dotY: 30,
  },
  {
    line: 'M 0 54 C 14 62, 28 38, 42 42 C 56 46, 66 26, 82 32',
    area: 'M 0 54 C 14 62, 28 38, 42 42 C 56 46, 66 26, 82 32 L 82 82 L 0 82 Z',
    dotX: 64,
    dotY: 32,
  },
  {
    line: 'M 0 64 C 18 48, 32 52, 46 34 C 58 20, 70 30, 82 20',
    area: 'M 0 64 C 18 48, 32 52, 46 34 C 58 20, 70 30, 82 20 L 82 82 L 0 82 Z',
    dotX: 68,
    dotY: 26,
  },
];

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

function resolveTheme(category: string): ArtworkTheme {
  const key = (category || '').trim().toLowerCase();
  return ARTWORK_THEMES[key] ?? ARTWORK_THEMES.market;
}

function resolveDisplayTicker(currency: string, category: string, source: string, fallback: string): string {
  const cur = (currency || '').trim().toUpperCase();
  if (cur && cur.length <= 6) return cur;
  const cat = (category || '').trim().toUpperCase();
  if (cat && cat !== 'ALL' && cat.length <= 6) return cat;
  const src = (source || '').trim().replace(/[^A-Za-z]/g, '').toUpperCase();
  if (src.length >= 2) return src.slice(0, 3);
  return fallback;
}

/**
 * Pure vector editorial cover & thumbnail visual for text-only market wire stories.
 * Gives phones the unmistakable Google News visual rhythm (hero cover banner +
 * right-aligned 82x82 rounded square thumbnails) with zero external image requests.
 */
export const NewsEditorialArtwork: React.FC<NewsEditorialArtworkProps> = memo(
  function NewsEditorialArtwork({
    itemId,
    category,
    currency,
    source,
    isImportant,
    isDark,
    variant,
  }) {
    const theme = resolveTheme(category);
    const gradientColors = isDark ? theme.gradientDark : theme.gradientLight;
    const strokeColor = isDark ? theme.strokeDark : theme.strokeLight;
    const fillColor = isDark ? theme.fillDark : theme.fillLight;
    const textColor = isDark ? theme.textDark : theme.textLight;
    const subColor = isDark ? theme.subDark : theme.subLight;
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const borderColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)';
    const ticker = resolveDisplayTicker(currency, category, source, theme.defaultTicker);
    const curveIdx = Math.abs(itemId || 0) % 3;

    if (variant === 'thumb') {
      const curve = THUMB_CURVES[curveIdx];
      return (
        <View
          accessible={false}
          pointerEvents="none"
          style={[styles.thumbRoot, { borderColor }]}
        >
          <LinearGradient
            colors={[gradientColors[0], gradientColors[1], gradientColors[2]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Svg
            width="100%"
            height="100%"
            viewBox="0 0 82 82"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
          >
            <Line x1="0" y1="28" x2="82" y2="28" stroke={gridColor} strokeWidth="0.75" />
            <Line x1="0" y1="54" x2="82" y2="54" stroke={gridColor} strokeWidth="0.75" />
            <Path d={curve.area} fill={fillColor} />
            <Path
              d={curve.line}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2"
              strokeLinecap="round"
            />
            <Circle cx={curve.dotX} cy={curve.dotY} r="3" fill={strokeColor} />
          </Svg>

          <View style={styles.thumbTopRow}>
            <Ionicons name={theme.icon} size={12} color={subColor} />
            {isImportant ? (
              <Ionicons name="star" size={10} color={isDark ? '#FBBF24' : '#D97706'} />
            ) : null}
          </View>

          <View style={styles.thumbBottom}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              style={[styles.thumbTicker, { color: textColor }]}
            >
              {ticker}
            </Text>
          </View>
        </View>
      );
    }

    const curve = HERO_CURVES[curveIdx];
    const isHero = variant === 'hero';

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
          colors={[gradientColors[0], gradientColors[1], gradientColors[2]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />

        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 372 152"
          preserveAspectRatio="none"
          style={StyleSheet.absoluteFill}
        >
          <Line x1="0" y1="38" x2="372" y2="38" stroke={gridColor} strokeWidth="1" />
          <Line x1="0" y1="76" x2="372" y2="76" stroke={gridColor} strokeWidth="1" />
          <Line x1="0" y1="114" x2="372" y2="114" stroke={gridColor} strokeWidth="1" />
          <Rect x="258" y="96" width="8" height="32" rx="2" fill={fillColor} />
          <Rect x="274" y="84" width="8" height="44" rx="2" fill={fillColor} />
          <Rect x="290" y="72" width="8" height="56" rx="2" fill={fillColor} />
          <Rect x="306" y="80" width="8" height="48" rx="2" fill={fillColor} />
          <Rect x="322" y="60" width="8" height="68" rx="2" fill={fillColor} />
          <Path d={curve.area} fill={fillColor} />
          <Path
            d={curve.line}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <Circle cx={curve.dotX} cy={curve.dotY} r="7" fill={fillColor} />
          <Circle cx={curve.dotX} cy={curve.dotY} r="3.5" fill={strokeColor} />
        </Svg>

        <View style={isHero ? styles.heroContent : styles.readerBannerContent}>
          <View style={styles.heroTopRow}>
            <View
              style={[
                styles.heroKickerPill,
                {
                  backgroundColor: isDark
                    ? 'rgba(19, 19, 20, 0.52)'
                    : 'rgba(255, 255, 255, 0.78)',
                  borderColor,
                },
              ]}
            >
              <Ionicons
                name={isImportant ? 'star' : theme.icon}
                size={11}
                color={isImportant ? (isDark ? '#FBBF24' : '#D97706') : strokeColor}
              />
              <Text style={[styles.heroKickerText, { color: textColor }]}>
                {isHero
                  ? isImportant
                    ? 'KEY BRIEFING'
                    : 'TOP STORY'
                  : theme.deskLabel.toUpperCase()}
              </Text>
            </View>
          </View>

          <View style={styles.heroBottomRow}>
            <Text style={[isHero ? styles.heroTicker : styles.readerTicker, { color: textColor }]}>
              {ticker}
            </Text>
            <Text numberOfLines={1} style={[styles.heroDeskLabel, { color: subColor }]}>
              {theme.deskLabel}
            </Text>
          </View>
        </View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  thumbRoot: {
    width: 82,
    height: 82,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    justifyContent: 'space-between',
    padding: 8,
    flexShrink: 0,
  },
  thumbTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  thumbBottom: {
    alignItems: 'flex-start',
  },
  thumbTicker: {
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  heroRoot: {
    height: 152,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  heroContent: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    justifyContent: 'space-between',
  },
  readerBannerRoot: {
    height: 86,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    marginBottom: 16,
  },
  readerBannerContent: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    justifyContent: 'space-between',
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  heroKickerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  heroKickerText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.65,
  },
  heroBottomRow: {
    gap: 2,
  },
  heroTicker: {
    fontFamily: MONO_FONT,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  readerTicker: {
    fontFamily: MONO_FONT,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  heroDeskLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.15,
  },
});
