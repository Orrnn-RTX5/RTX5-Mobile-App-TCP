// =============================================================================
// FILE: SubComponents.tsx
//
// What this file does:
// Small building blocks for the Quote Details screen:
// - SymbolFlags: two country flags for a currency pair (for example EUR and USD), or an icon for
//   gold, crypto or indices.
// - Section: a card with a title that can be folded open and closed.
// - Row: one "label - value" line in a table.
// - MetricPill: a small box with an icon, a label and a value (Mid, Open, Prev, Vol).
// - RangeBar: a bar that shows where the price is between the day's low and high.
// - MomentumBar: the buyers / sellers bar ("market sentiment").
//
// Each part reads the theme itself and takes only its own style group from styles.ts.
// =============================================================================

// Imports: a fast button, React, React Native parts, icons, gradients, theme hooks, the sentiment
// type, the flag/icon tables and the styles.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

/**
 * Shared sub-components for SymbolDetailsScreen — flag pair, section card,
 * key/value row, metric pill, range bar, and momentum (sentiment) bar.
 */
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTheme } from '../../../ui/theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';
import { isOfflineNetwork, subscribeNetworkQuality } from '../../../utils/networkQuality';
import type { MarketSentimentSnapshot } from '../../../domain/marketSentiment';
import { ASSET_ICONS, CC, flagUrl } from './instrumentMeta';
import { makeSymbolDetailsStyles } from './styles';

function CurrencyFlagCircle({
  cc,
  currencyCode,
  ringStyle,
  imgStyle,
  isDark,
  textColor,
}: {
  cc: string;
  currencyCode: string;
  ringStyle: StyleProp<ViewStyle>;
  imgStyle: StyleProp<ImageStyle>;
  isDark: boolean;
  textColor: string;
}) {
  const [loadFailed, setLoadFailed] = useState(false);
  const isOffline = useSyncExternalStore(
    subscribeNetworkQuality,
    isOfflineNetwork,
    isOfflineNetwork,
  );

  // Recover automatically if the symbol changes or network connectivity returns.
  useEffect(() => {
    if (!isOffline) {
      setLoadFailed(false);
    }
  }, [cc, isOffline]);

  const fallbackLabel = (currencyCode || cc).toUpperCase().slice(0, 3);
  const showFallback = isOffline || loadFailed;

  return (
    <View
      style={[
        ringStyle,
        showFallback && [
          flagFallbackStyles.fallbackRing,
          { backgroundColor: isDark ? '#27272A' : '#E2E8F0' },
        ],
      ]}
    >
      {showFallback ? (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          allowFontScaling={false}
          style={[flagFallbackStyles.fallbackCode, { color: textColor }]}
        >
          {fallbackLabel}
        </Text>
      ) : (
        <Image
          source={{ uri: flagUrl(cc) }}
          style={imgStyle}
          onError={() => setLoadFailed(true)}
        />
      )}
    </View>
  );
}

const flagFallbackStyles = StyleSheet.create({
  fallbackRing: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackCode: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 0.2,
    textAlign: 'center',
  },
});

/**
 * Shows the picture next to a symbol: two overlapping round flags for a currency pair, an icon for
 * known assets (bitcoin, gold, indices), or a globe when nothing matches.
 */
export function SymbolFlags({ symbol }: { symbol: string }) {
  // Theme colors, dark mode, and the flag styles (rebuilt only when the theme changes). useMemo =
  // remembers a value until its inputs change.
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const fl = useMemo(() => makeSymbolDetailsStyles(T, isDark).fl, [T, isDark]);

  // Remove a trailing "m" broker suffix, then split the name: the first 3 letters (base currency,
  // for example EUR) and the next 3 (quote currency, for example USD).
  const core = symbol.replace(/m$/i, '');
  const base3 = core.slice(0, 3);
  const quote3 = core.length >= 6 ? core.slice(3, 6) : '';

  // Country codes for both currencies (for the flag images), and an asset icon for the first 3
  // letters if there is one.
  const baseCC = CC[base3];
  const quoteCC = CC[quote3];
  const assetIcon = ASSET_ICONS[base3];

  // A normal currency pair: two flags, the second overlapping the first.
  if (baseCC && quoteCC && !assetIcon) {
    return (
      <View style={fl.wrap}>
        <CurrencyFlagCircle
          cc={baseCC}
          currencyCode={base3}
          ringStyle={fl.ring}
          imgStyle={fl.img}
          isDark={isDark}
          textColor={T.textSub}
        />
        <CurrencyFlagCircle
          cc={quoteCC}
          currencyCode={quote3}
          ringStyle={[fl.ring, fl.overlap]}
          imgStyle={fl.img}
          isDark={isDark}
          textColor={T.textSub}
        />
      </View>
    );
  }

  // A known asset such as BTC or XAU: show its icon in blue.
  if (assetIcon) {
    return (
      <View style={fl.iconWrap}>
        <Ionicons name={assetIcon} size={22} color="#3B82F6" />
      </View>
    );
  }

  // Anything else: a grey globe icon.
  return (
    <View style={fl.iconWrap}>
      <Ionicons name="globe-outline" size={22} color={T.textMuted} />
    </View>
  );
}

/**
 * A card with a header (icon, title, arrow). Tapping the header folds the content in or out. It
 * starts open.
 */
export function Section({ title, icon, children }: { title: string; icon: keyof typeof Ionicons.glyphMap; children: React.ReactNode }) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const sec = useMemo(() => makeSymbolDetailsStyles(T, isDark).sec, [T, isDark]);

  // Open or closed. useState = a value the component remembers; changing it redraws the component.
  const [expanded, setExpanded] = useState(true);

  return (
    // The card.
    <View style={sec.card}>
      {/* Header: tap to open or close. It has a very soft gradient background. */}
      <Pressable onPress={() => setExpanded(e => !e)}>
        <LinearGradient colors={isDark ? ['rgba(59,130,246,0.06)', 'rgba(59,130,246,0)'] : ['rgba(0,0,0,0.02)', 'rgba(0,0,0,0)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={sec.headerGrad}>
          {/* Small icon box, the title, a flexible empty space, and an up/down arrow on the right. */}
          <View style={sec.iconBox}>
            <Ionicons name={icon} size={13} color={isDark ? "#60A5FA" : T.trading.buy.primary} />
          </View>
          <Text style={sec.title}>{title}</Text>
          <View style={{ flex: 1 }} />
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={T.textMuted} />
        </LinearGradient>
      </Pressable>

      {/* The content, only while open. */}
      {expanded && children}
    </View>
  );
}

/**
 * One table row: label on the left, value on the right (in the accent color when given). The last
 * row has no line below.
 */
export function Row({ label, value, accent, last = false }: { label: string; value: string; accent?: string; last?: boolean }) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const rw = useMemo(() => makeSymbolDetailsStyles(T, isDark).rw, [T, isDark]);

  return (
    <View style={[rw.row, last && { borderBottomWidth: 0 }]}>
      <Text style={rw.key}>{label}</Text>
      <Text style={[rw.val, accent ? { color: accent } : null]}>{value}</Text>
    </View>
  );
}

/**
 * A small box: icon and label on top, value below. The accent color, when given, colors the icon
 * and the value.
 */
export function MetricPill({ label, value, accent, icon }: { label: string; value: string; accent?: string; icon: keyof typeof Ionicons.glyphMap }) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const mp = useMemo(() => makeSymbolDetailsStyles(T, isDark).mp, [T, isDark]);

  return (
    // The pill: icon and label in one row, the value below.
    <View style={mp.chip}>
      <View style={mp.iconRow}>
        <Ionicons name={icon} size={14} color={accent ?? T.textSub} />
        <Text style={mp.lbl}>{label}</Text>
      </View>
      <Text style={[mp.val, accent ? { color: accent } : null]}>{value}</Text>
    </View>
  );
}

/**
 * A thin bar with a knob. pos is the price position from 0 (day low) to 100 (day high).
 */
export function RangeBar({ pos, color }: { pos: number; color: string }) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const rangeB = useMemo(() => makeSymbolDetailsStyles(T, isDark).rangeB, [T, isDark]);

  return (
    // The grey track.
    <View style={rangeB.track}>
      {/* Colored fill from the left edge up to the price position, fading in from transparent. */}
      <LinearGradient
        colors={['transparent', color]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
        style={[rangeB.fill, { width: `${pos}%` as any }]}
      />

      {/* The round knob at the price position, with a soft glow in the same color. */}
      <View style={[rangeB.knob, { left: `${pos}%` as any, borderColor: color, shadowColor: color, shadowOpacity: 0.15, shadowRadius: 2, shadowOffset: { width: 0, height: 0 } }]} />
    </View>
  );
}

/**
 * The "Market Sentiment" bar: green buyers percent on the left, red sellers percent on the right,
 * and a two-color bar between them. The split comes from where the price sits in the day's range.
 */
export function MomentumBar({ sentiment }: { sentiment: MarketSentimentSnapshot }) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const mom = useMemo(() => makeSymbolDetailsStyles(T, isDark).mom, [T, isDark]);
  const { buyPct, sellPct } = sentiment;

  return (
    // Title row.
    <View style={mom.container}>
      <View style={mom.header}>
        <Text style={mom.title}>MARKET SENTIMENT</Text>
      </View>

      {/* Buyers percent, the bar (green part and red part sized by the percents), and sellers
          percent. */}
      <View style={mom.barRow}>
        <Text style={[mom.pctText, { color: T.up }]}>{buyPct.toFixed(0)}%</Text>
        <View style={mom.barTrack}>
          <LinearGradient colors={[T.up, T.upGlow]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[mom.barFillLeft, { width: `${buyPct}%` as any }]} />
          <LinearGradient colors={[T.downGlow, T.down]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[mom.barFillRight, { width: `${sellPct}%` as any }]} />
        </View>
        <Text style={[mom.pctText, { color: T.down }]}>{sellPct.toFixed(0)}%</Text>
      </View>

      {/* BUYERS and SELLERS labels under the bar. */}
      <View style={mom.labelRow}>
        <Text style={[mom.label, { color: T.up }]}>BUYERS</Text>
        <Text style={[mom.label, { color: T.down }]}>SELLERS</Text>
      </View>
    </View>
  );
}
