// =============================================================================
// FILE: TradingSignalDetailsModal.tsx
//
// A pop-up panel that shows the details of a "Trading Central" trading signal for a symbol.
// Trading Central is a company that publishes market analysis. A signal here says where the price
// may go today ("intraday"), with resistance levels (prices it may struggle to go above), support
// levels (prices it may struggle to fall below) and a pivot (the key middle price). The panel
// slides up from the bottom and covers 90% of the screen height. It shows:
// - a close (X) button
// - a headline, the symbol with its name, price and change
// - a grey box where a chart picture would go
// - an "Intraday" badge, the time and a Trading Central logo box
// - a short summary, "Our preference" text, and the list of levels with dots for strength
// Only the symbol name comes from the app. All other texts and numbers are fixed sample values
// written in this file (a design mock-up), not live data. Used by ChartScreen.web.tsx (the web
// version of the chart screen).
// =============================================================================

// A faster button than React Native's Pressable, used here under the same name.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: TradingSignalDetailsModal
 * 
 * A modal that expands on "Trading Central" analytic signals, detailing
 * specific intraday resistance/support levels and their associated price pivot points.
 */

// Icons, React, React Native parts, safe area insets (space for system bars), dark mode and theme.
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { Image, Modal, ScrollView, StyleSheet, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDarkTheme } from '../../state/themeMode';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { useTheme } from '../../ui/theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// visible: show or hide the panel. onClose: called when the user closes it. symbol: the symbol
// name shown in the panel.
type Props = {
  visible: boolean;
  onClose: () => void;
  symbol: string;
};

/**
 * Pop-up panel with the details of a trading signal. Draws nothing while hidden.
 */
export function TradingSignalDetailsModal({ visible, onClose, symbol }: Props) {
  // Theme colors and dark mode. useMemo remembers the styles and only rebuilds them when the theme
  // changes. Insets give the space taken by the phone's bottom bar.
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const styles = React.useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const insets = useSafeAreaInsets();

  // Hidden: draw nothing.
  if (!visible) return null;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      {...OVERLAY_MODAL_PROPS}
      onRequestClose={onClose}
    >
      {/* A dark see-through layer over the whole screen. */}
      <View style={[styles.modalOverlay, { paddingTop: insets.top }]} pointerEvents="box-none">
        {/* An invisible full-screen button behind the panel; tapping outside the panel closes it. */}
        {/* Tap-outside-to-dismiss */}
        <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />
        
        {/* The white (or dark) panel with rounded top corners. The bottom padding keeps content above
            the phone's bottom bar. */}
        <View
          style={[
            styles.modalContainer,
            {
              paddingBottom: Math.max(insets.bottom, 16),
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
        >
          {/* Top row with the close (X) button on the right. */}
          <View style={styles.modalHeader}>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={24} color={T.text} />
            </Pressable>
          </View>

          {/* The scrolling content of the panel. */}
          <ScrollView
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            style={styles.container} 
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
        {/* Big headline. */}
        <Text style={styles.mainTitle}>Intraday: key resistance at 4895.</Text>

        {/* Symbol row: a coin icon, the symbol name and its full name on the left; price and change
            on the right. */}
        <View style={styles.symbolHeader}>
          <View style={styles.symbolLeft}>
            <View style={styles.coinIconPlaceholder}>
              <Text style={{ fontSize: FONT_SIZE.title }}>🪙</Text>
            </View>
            <View>
              <Text style={styles.symbolName}>{symbol}</Text>
              <Text style={styles.symbolDesc}>Gold vs US Dollar</Text>
            </View>
          </View>

          {/* Price and the change in percent (shown in the down color). */}
          <View style={styles.symbolRight}>
            <Text style={styles.priceText}>4858.00</Text>
            <Text style={styles.changeText}>↓ 0.10%</Text>
          </View>
        </View>

        {/* Grey box where the signal's chart picture would be shown. */}
        {/* Mock Chart Image */}
        <View style={[styles.chartContainer, { justifyContent: 'center', alignItems: 'center', backgroundColor: isDark ? '#1E1E1E' : '#F1F5F9' }]}>
          <Text style={{ color: T.textMuted, fontSize: FONT_SIZE.base }}>[Chart Image Placeholder]</Text>
        </View>

        {/* Row with a red "Intraday" badge with a down arrow, the signal time, and a small logo
            box. */}
        <View style={styles.timestampRow}>
          <View style={styles.intradayBadge}>
            <Ionicons name="arrow-down" size={14} color="#FFF" />
            <Text style={styles.intradayText}>Intraday</Text>
          </View>
          <Text style={styles.timeText}>Mar 19, 2026 8:42:00 AM</Text>
          <View style={styles.tcLogoPlaceholder}>
            <Text style={styles.tcLogoText}>TRADING {"\n"}CENTRAL</Text>
          </View>
        </View>

        {/* Short summary of the expected move. */}
        <Text style={styles.synopsisText}>
          {symbol} may fall 53.00 - 83.00 USD
        </Text>

        {/* "Our preference": the suggested trade idea. */}
        <View style={styles.preferenceBox}>
          <Text style={styles.preferenceTitle}>Our preference</Text>
          <Text style={styles.preferenceDesc}>
            Short positions below 4895 with targets at 4805 & 4775 in extension.
          </Text>
        </View>

        {/* The price levels from top to bottom: three resistance levels (up color), the last price,
            the pivot (blue) and three support levels (down color). More dots mean a stronger level. */}
        <View style={styles.levelsList}>
          <LevelRow value="4975.00" label="Resistance" dots={3} color={T.up} />
          <LevelRow value="4940.00" label="Resistance" dots={2} color={T.up} />
          <LevelRow value="4895.00" label="Resistance" dots={1} color={T.up} />
          
          {/* The last (current) price, between resistance and support. */}
          <View style={styles.currentPriceRow}>
            <Text style={[styles.levelValue, { color: T.text }]}>4858.00</Text>
            <Text style={[styles.levelLabel, { color: T.text }]}>Last</Text>
          </View>

          <LevelRow value="4895.00" label="Pivot" color="#3B82F6" />
          <LevelRow value="4805.00" label="Support" dots={1} color={T.down} />
          <LevelRow value="4775.00" label="Support" dots={2} color={T.down} />
          <LevelRow value="4740.00" label="Support" dots={3} color={T.down} />
        </View>

        {/* Empty space at the end of the list. */}
        <View style={{ height: 40 }} />
      </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// One level row: the price, the label (Resistance / Pivot / Support) and 0 to 3 small dots, all in
// the given color.
function LevelRow({ value, label, dots, color }: { value: string; label: string; dots?: number; color: string }) {
  return (
    <View style={stylesShared.levelRow}>
      <Text style={[stylesShared.levelValue, { color }]}>{value}</Text>
      <View style={stylesShared.labelGroup}>
        <Text style={[stylesShared.levelLabel, { color }]}>{label}</Text>

        {/* Draw the dots only when a dot count is given. */}
        {dots && (
          <View style={stylesShared.dotsCont}>
            {Array.from({ length: dots }).map((_, i) => (
              <View key={i} style={[stylesShared.dot, { backgroundColor: color }]} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

// Styles for the level rows. They do not depend on the theme, so they are made once.
const stylesShared = StyleSheet.create({
  // One row, the price text with a fixed width so labels line up, and the label group.
  levelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },

  levelValue: {
    width: 90,
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
  },

  labelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  // The label text, the dots row, and one small round dot.
  levelLabel: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.medium,
  },

  dotsCont: {
    flexDirection: 'row',
    gap: 3,
  },

  dot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
});

// Styles for the panel. They depend on the theme colors and dark mode.
function makeStyles(T: any, isDark: boolean) {
  return StyleSheet.create({
    // The dark layer over the whole screen, drawn above everything; the panel sits at the bottom.
    modalOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 9999,
      elevation: 9999,
      backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'flex-end',
    },

    // The panel: rounded top corners, 90% of the screen height.
    modalContainer: {
      width: '100%',
      maxWidth: 520,
      alignSelf: 'center',
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      height: '90%',
    },

    // The top row with a thin line under it, and the close button.
    modalHeader: {
      alignItems: 'flex-end',
      padding: 16,
      borderBottomWidth: 1,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : '#E2E8F0',
    },

    closeBtn: {
      padding: 4,
    },

    // The scroll area and its inner padding.
    container: {
      flex: 1,
    },

    content: {
      padding: 20,
    },

    // The headline text.
    mainTitle: {
      fontSize: FONT_SIZE.hero,
      fontWeight: FONT_WEIGHT.bold,
      color: T.text,
      marginBottom: 24,
      lineHeight: 32,
    },

    // The symbol row and its left part (icon and names).
    symbolHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 20,
    },

    symbolLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    // The round coin icon.
    coinIconPlaceholder: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: isDark ? '#1E1E1E' : '#F1F5F9',
      justifyContent: 'center',
      alignItems: 'center',
    },

    // The symbol name and its full name under it.
    symbolName: {
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      color: T.text,
    },

    symbolDesc: {
      fontSize: FONT_SIZE.base,
      color: T.textMuted,
      marginTop: 2,
    },

    // The right part: price and change.
    symbolRight: {
      alignItems: 'flex-end',
    },

    priceText: {
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      color: T.text,
    },

    changeText: {
      fontSize: FONT_SIZE.base,
      color: T.down, // Hardcoded red to match mock, but should ideally be dynamic
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
    },

    // The chart picture box and the picture inside it.
    chartContainer: {
      width: '100%',
      aspectRatio: 1.5,
      borderRadius: 12,
      overflow: 'hidden',
      marginBottom: 16,
      backgroundColor: '#FFF', // Keeping white even in dark mode for image clarity
      borderWidth: 1,
      borderColor: isDark ? '#334155' : '#E2E8F0',
    },

    chartImage: {
      width: '100%',
      height: '100%',
    },

    // The badge / time / logo row.
    timestampRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 24,
    },

    // The red "Intraday" badge and its text.
    intradayBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: T.down,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 4,
      gap: 4,
    },

    intradayText: {
      color: '#FFF',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    // The time text.
    timeText: {
      fontSize: FONT_SIZE.base,
      color: T.textMuted,
    },

    // The small green logo box and its tiny text.
    tcLogoPlaceholder: {
      backgroundColor: T.trading.profit,
      borderRadius: 12,
      paddingHorizontal: 6,
      paddingVertical: 3,
      justifyContent: 'center',
      alignItems: 'center',
    },

    tcLogoText: {
      fontSize: FONT_SIZE.nano,
      color: '#FFF',
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
      lineHeight: 8,
    },

    // The summary text.
    synopsisText: {
      fontSize: FONT_SIZE.titleSm,
      color: T.textMuted,
      marginBottom: 16,
    },

    // The "Our preference" block, its title and text.
    preferenceBox: {
      marginBottom: 24,
    },

    preferenceTitle: {
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.uiSemibold,
      color: T.text,
      marginBottom: 8,
    },

    preferenceDesc: {
      fontSize: FONT_SIZE.xl,
      color: T.text,
      lineHeight: 24,
    },

    // The list of levels and the current price row.
    levelsList: {
      paddingTop: 8,
    },

    currentPriceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
    },

    // Price and label text in the current price row.
    levelValue: {
      width: 90,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
    },

    levelLabel: {
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
    },
  });
}
