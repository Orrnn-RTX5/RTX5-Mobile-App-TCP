// =============================================================================
// FILE: ChartColorsScreen.tsx
//
// What this file does:
// The chart Colors page. It lists the colours of the chart's price drawing, in four groups:
// Candles (up and down), Hollow candles (body), Bars (up and down) and Line (body). Each row shows
// the colour code and a small colour square. Tapping a row opens a panel at the bottom of the
// screen with preset colours; tapping one saves it.
//
// Saving a colour switches the chart colour scheme to "Custom". When the user was on a ready-made
// scheme before, all other colours are first saved exactly as they look now, so only the chosen
// colour changes on screen.
//
// Main pieces, in order:
// 1. SECTIONS: the groups and rows of the list.
// 2. ChartColorsScreen: reads the colours, handles the choice, draws the list and the colour
//    panel.
// 3. Styles.
//
// Opened from the chart settings (route file app/chart/colors.tsx). Colours are stored in the user
// preferences store.
// =============================================================================

// A button that reacts quickly to touches, used here under the usual name for a button.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: ChartColorsScreen
 * 
 * Provides an interface for customizing the colors of diverse chart components.
 * Designed with a premium, dynamic interface for professional traders.
 */

// Icons, React, React Native views and a pop-up (Modal), safe-area insets, theme, user preferences
// (chart colours), translations and shared pop-up settings.
import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useMemo, useState } from 'react';
import { Modal } from 'react-native';
import { ScrollView, StyleSheet, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveChartColorsForTheme, useUserPreferences } from '../../state/userPreferences';
import { useTranslation } from '../../i18n/useTranslation';
import { ThemeColors } from '../../ui/theme/glass';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import type { ChartColorsConfig } from '../../state/userPreferences';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// One row of the list: its label and which saved colour it edits.
type ColorRow = { label: string; keyId: keyof ChartColorsConfig };

// The groups shown on the page, in order, each with its rows.
const SECTIONS: { title: string; items: ColorRow[] }[] = [
  {
    title: 'CANDLES',
    items: [
      { label: 'Uptrend', keyId: 'candlesUptrend' },
      { label: 'Downtrend', keyId: 'candlesDowntrend' },
    ],
  },
  {
    title: 'HOLLOW CANDLES',
    items: [
      { label: 'Body', keyId: 'hollowBody' },
    ],
  },
  {
    title: 'BARS',
    items: [
      { label: 'Uptrend', keyId: 'barsUptrend' },
      { label: 'Downtrend', keyId: 'barsDowntrend' },
    ],
  },
  {
    title: 'LINE',
    items: [
      { label: 'Body', keyId: 'lineBody' },
    ],
  },
];

/**
 * The Colors page of the chart settings.
 */
export function ChartColorsScreen() {
  // Translate function, theme colours, dark mode flag, safe-area insets and the saved chart
  // colours.
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const chartColors = useUserPreferences((s) => s.chartColors);

  // The router, loaded on demand. It is not used further in this page.
  const router = require('expo-router').useRouter();
  
  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the styles for the current theme.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // useState = a value the screen remembers; changing it redraws the screen. Here: which colour is
  // being edited. While it is set, the colour panel is open.
  const [activeKey, setActiveKey] = useState<keyof ChartColorsConfig | null>(null);

  // The chosen colour scheme (a ready-made one, or "custom") and the function that saves a colour.
  const chartColorScheme = useUserPreferences((s) => s.chartColorScheme);
  const setChartColor = useUserPreferences((s) => s.setChartColor);

  // The colours as the chart really shows them now. Ready-made schemes adjust some colours to dark
  // or light mode, so the saved values alone are not enough.
  const resolvedChartColors = useMemo(
    () => resolveChartColorsForTheme(chartColors, chartColorScheme, isDark),
    [chartColorScheme, chartColors, isDark],
  );

  // The colours offered in the panel, including "transparent" (no colour).
  const PRESET_COLORS = [
    '#2962FF', '#EF5350', '#26A69A', '#F59E0B', '#8B5CF6', 
    '#EC4899', '#14B8A6', '#1E293B', '#F8FAFC', '#FFFFFF', '#000000',
    'transparent'
  ];

  // Text shown next to the square: the colour code in capitals, or "TRANSPARENT".
  const resolveHexLabel = (value: string | undefined) =>
    value && value !== 'transparent' ? value.toUpperCase() : t('Transparent').toUpperCase();

  // Saves the colour the user tapped for the row being edited, then closes the panel.
  const handleSelectColor = (color: string) => {
    // No row is being edited (should not happen while the panel is open).
    if (!activeKey) return;

    // Leaving a ready-made scheme: first save every other colour as it looks now.
    // Entering Custom from a preset scheme: freeze the theme-resolved palette
    // first so the other structural colors keep looking exactly as rendered
    // (see ChartPropertiesScreen.commitChartColor).
    if (chartColorScheme !== 'custom') {
      (Object.keys(resolvedChartColors) as Array<keyof ChartColorsConfig>).forEach((paletteKey) => {
        const paletteValue = resolvedChartColors[paletteKey];
        if (paletteKey !== activeKey && typeof paletteValue === 'string') {
          setChartColor(paletteKey, paletteValue);
        }
      });
    }

    // Save the chosen colour (this also switches the scheme to "custom") and close the panel.
    setChartColor(activeKey, color);
    setActiveKey(null);
  };


  // The page: a scrolling list of colour groups and the colour panel.
  return (
    <Screen style={styles.screen}>
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'} style={styles.scrollView} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* One block per group; the first has less space above it. */}
        {SECTIONS.map((section, sIdx) => (
          <View key={section.title} style={{ marginTop: sIdx === 0 ? 8 : 24 }}>
            {/* Group title in small capitals. */}
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeader}>{t(section.title)}</Text>
            </View>

            {/* Rounded card holding the rows of the group. */}
            <View style={[styles.sectionCard, styles.cardShadow]}>
              {section.items.map((item, idx) => (
                <View key={item.label}>
                  {/* One colour row. Tapping it opens the colour panel for this colour. The row
                      darkens a little while pressed. */}
                  <Pressable onPress={() => setActiveKey(item.keyId)}
                    style={({ pressed }) => [
                      styles.colorRow,
                      pressed && { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)' }
                    ]}
                  >
                    {/* Left: Label */}
                    <View style={styles.rowLeft}>
                      <Text style={styles.rowLabel}>{t(item.label)}</Text>
                    </View>

                    {/* Right: Hex Code & Color Swatch */}
                    <View style={styles.rowRight}>
                      {/* Colour code, colour square with a light shine on top, and an arrow. */}
                      <Text style={styles.hexText}>{resolveHexLabel(resolvedChartColors[item.keyId])}</Text>
                      <View style={styles.colorSwatchWrap}>
                        <View style={[styles.colorSwatch, { backgroundColor: resolvedChartColors[item.keyId] }]} />
                        <View style={styles.colorSwatchHighlight} />
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={T.textMuted} style={{ marginLeft: 6 }} />
                    </View>
                  </Pressable>

                  {/* Thin line between rows (not after the last one). */}
                  {idx < section.items.length - 1 && <View style={styles.separator} />}
                </View>
              ))}
            </View>
          </View>
        ))}

        {/* Empty space at the end of the list. */}
        <View style={{ height: 60 }} />
      </ScrollView>
    
      
      
      {/* Colour panel: a see-through pop-up mounted only while a row is being edited, without animation.
          The Android back button closes it. */}
      {activeKey ? (
      <Modal
        transparent
        visible
        animationType="none"
        {...OVERLAY_MODAL_PROPS}

        // See ChartPropertiesScreen: the first translucent-nav modal of an
        // Android process lays out under the opaque nav bar. Non-translucent
        // keeps every open at identical geometry.
        navigationBarTranslucent={false}
        statusBarTranslucent={false}
        onRequestClose={() => setActiveKey(null)}
      >
        {/* Dark background. Tapping it closes the panel without a change. */}
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }} onPress={() => setActiveKey(null)}>
          {/* The panel at the bottom with rounded top corners. On iPhone the bottom space grows
              with the home bar. Taps on the panel do not reach the background, so they do not close
              it. */}
          <Pressable style={{ backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: Platform.OS === 'ios' ? Math.max(48, 24 + insets.bottom) : 48 }} onPress={(e) => e.stopPropagation()}>
            {/* Panel title "Select Color". */}
            <Text style={{ fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, color: isDark ? '#FFFFFF' : '#000000', marginBottom: 16, textAlign: 'center' }}>{t('Select Color')}</Text>

            {/* The colour circles, wrapped over several rows. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
              {PRESET_COLORS.map(c => (
                // One round colour button. Tapping it saves this colour. "Transparent" has a
                // thinner border.
                <Pressable
                  key={c}
                  onPress={() => handleSelectColor(c)}
                  style={{
                    width: 42, height: 42, borderRadius: 21, backgroundColor: c,
                    borderWidth: c === 'transparent' ? 1 : 2,
                    borderColor: c === 'transparent' ? (isDark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.2)') : (isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)'),
                    alignItems: 'center', justifyContent: 'center',
                    overflow: 'hidden'
                  }}
                >
                  {/* The "transparent" circle shows a red slash line. */}
                  {c === 'transparent' && <View style={{ width: 60, height: 2, backgroundColor: '#EF5350', transform: [{ rotate: '45deg' }] }} />}
                </Pressable>
              ))}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
      ) : null}

    </Screen>

  );
}

// Builds the page styles for the current theme.
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // The page background and the scroll area.
    screen: {
      backgroundColor: T.bg,
      paddingHorizontal: 0,
    },

    scrollView: {
      flex: 1,
    },

    scrollContent: {
      paddingBottom: 48,
    },

    // Group title row and its small grey upper-case text.
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 22,
      paddingBottom: 10,
      gap: 8,
    },

    sectionHeader: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      color: isDark ? 'rgba(255,255,255,0.4)' : '#64748B',
      letterSpacing: 1.2,
      textTransform: 'uppercase',
    },

    // The rounded card around a group's rows.
    sectionCard: {
      backgroundColor: isDark ? 'rgba(30, 41, 59, 0.4)' : '#FFFFFF',
      marginHorizontal: 16,
      borderRadius: 18,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.05)' : '#E2E8F0',
    },

    // Soft shadow under the card, written per platform (iPhone, Android, web).
    cardShadow: {
      ...Platform.select({
        ios: {
          shadowColor: isDark ? '#000' : '#475569',
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: isDark ? 0.3 : 0.06,
          shadowRadius: 16,
        },
        android: {
          elevation: isDark ? 0 : 4,
        },
        web: {
          boxShadow: isDark ? '0 8px 32px rgba(0,0,0,0.3)' : '0 8px 24px rgba(71, 85, 105, 0.05)',
        }
      })
    },

    // One row: label on the left, code and square on the right.
    colorRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 14,
      paddingHorizontal: 16,
      minHeight: 56,
    },

    rowLeft: {
      flexDirection: 'row',
      alignItems: 'center',
    },

    // Row label text.
    rowLabel: {
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? '#F8FAFC' : '#0F172A',
      letterSpacing: 0.3,
    },

    // Right side of a row, and the grey colour code text.
    rowRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    hexText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      color: isDark ? 'rgba(255,255,255,0.3)' : '#94A3B8',
      fontVariant: ['tabular-nums'],
    },

    // The colour square: a rounded frame, the colour filling it, and a light shine on top.
    colorSwatchWrap: {
      width: 32,
      height: 32,
      borderRadius: 10,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
      position: 'relative',
    },

    colorSwatch: {
      ...StyleSheet.absoluteFillObject,
    },

    colorSwatchHighlight: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: 'rgba(255,255,255,0.1)',
      borderTopWidth: 1,
      borderTopColor: 'rgba(255,255,255,0.3)',
      borderRadius: 8,
    },

    // Thin line between rows, starting a bit in from the left.
    separator: {
      height: 1,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F1F5F9',
      marginLeft: 60,
    },
  });
}
