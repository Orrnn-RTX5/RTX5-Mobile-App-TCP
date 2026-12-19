// =============================================================================
// FILE: IndicatorLevelScreen.tsx
//
// The "Level" screen: edits one level line of an indicator, like in MT5 (MetaTrader 5). An
// indicator is a calculated line on the chart (for example RSI). A level is a fixed horizontal
// line drawn on the indicator, such as 30 or 70 on RSI. The user reaches this screen by tapping a
// level on the indicator settings screen. What the user sees, top to bottom:
// - a top bar with a back arrow, the title "Level" and a red trash button to delete the level
// - "Level" card: the value and the description (tap opens a small edit box)
// - "Preview" card: a sample of the line with the chosen color, style and width
// - "Color" card: a grid of color squares
// - "Style" card: solid / dashed / dotted choices
// - "Width" card: 1 to 5 point choices
// - a pop-up box to type the value or the description
// All changes go straight into the shared indicator edit store (indicatorEditState.ts). The cards
// and rows come from IndicatorConfigPrimitives. Styles are at the bottom of the file.
// =============================================================================

// A faster button than React Native's Pressable, used here under the same name.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: IndicatorLevelScreen
 *
 * MT5-style horizontal-level editor — value, description, color, style, width.
 */

// Icons, navigation, React hooks, React Native parts, safe area insets (space for the notch and
// system bars), theme, translation, the shared edit store and the indicator line style list.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import {
  Card,
  LinePreview,
  MT5_COLOR_PALETTE,
  Row,
  SectionHeader,
  Separator,
} from './components/IndicatorConfigPrimitives';
import { useIndicatorEditState } from './indicatorEditState';
import { LINE_STYLE_OPTIONS, LineStyle } from './indicatorRegistry';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT } from '../../ui/theme/typography';
import type { ThemeColors } from '../../ui/theme/glass';
import {
  INDICATORS_AVAILABLE,
  INDICATORS_LOCKED_MESSAGE,
  INDICATORS_LOCKED_TITLE,
} from '../../config/indicatorAvailability';

// The line widths the user can pick, in points.
const WIDTHS = [1, 2, 3, 4, 5];

/**
 * Screen to edit one indicator level: value, description, color, line style and width. The level
 * id comes from the screen's route (address) parameters.
 */
export function IndicatorLevelScreen() {
  // Read the level id from the route, plus translation, theme colors, dark mode and safe area
  // insets.
  const { levelId } = useLocalSearchParams<{ levelId: string }>();
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // Read this level from the edit store, and the actions to change or delete it.
  const level = useIndicatorEditState((s) => s.levels.find((l) => l.id === levelId));
  const updateLevel = useIndicatorEditState((s) => s.updateLevel);
  const removeLevel = useIndicatorEditState((s) => s.removeLevel);

  // useState is a value the screen remembers; changing it redraws the screen. Here: which text
  // field is open in the pop-up box and what the user typed. Null means closed.
  const [edit, setEdit] = useState<{ field: 'value' | 'description'; value: string } | null>(null);

  // useMemo remembers the styles and only rebuilds them when the theme colors change.
  const bgColor = T.bg;
  const styles = useMemo(() => makeStyles(bgColor, isDark, T), [bgColor, isDark, T]);

  // The level was not found (for example it was deleted, or the id is missing): show only the top
  // bar with a back button.
  if (!level || !levelId) {
    return (
      <Screen style={styles.screen}>
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
          {/* Back arrow to the indicator settings screen. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/chart/indicator-config')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* Title in the middle, and an empty box on the right so the title stays centered. */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle}>{t('Level')}</Text>
          </View>
          <View style={styles.headerBackBtn} />
        </View>
      </Screen>
    );
  }

  // Saves what the user typed in the pop-up box, then closes the box.
  const commitEdit = () => {
    if (!INDICATORS_AVAILABLE) return;

    // The box is not open: nothing to save.
    if (!edit) return;

    // For the value, only save when the text is a real number; otherwise keep the old value.
    if (edit.field === 'value') {
      const parsed = Number(edit.value);
      if (Number.isFinite(parsed)) updateLevel(levelId, { value: parsed });

    // For the description, save the text as typed.
    } else {
      updateLevel(levelId, { description: edit.value });
    }

    setEdit(null);
  };

  // Defensively block level edits and deletions while indicators are locked.
  const handleOpenEdit = (field: 'value' | 'description', value: string) => {
    if (!INDICATORS_AVAILABLE) return;
    setEdit({ field, value });
  };

  const handleUpdateLevel = (patch: Partial<Pick<typeof level, 'color' | 'style' | 'width'>>) => {
    if (!INDICATORS_AVAILABLE) return;
    updateLevel(levelId, patch);
  };

  const handleRemoveLevel = () => {
    if (!INDICATORS_AVAILABLE) return;
    removeLevel(levelId);
    safeRouterBack(router, '/chart/indicator-config');
  };

  return (
    <Screen style={styles.screen}>
      {/* On iPhone, push the content up when the keyboard opens. */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        {/* Top bar. The top padding leaves room for the phone's status bar. */}
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
          {/* Back arrow: returns to the indicator settings screen. It reacts on finger down for
              speed. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/chart/indicator-config')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={T.text} />
          </Pressable>

          {/* The title in the middle. */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle}>{t('Level')}</Text>
          </View>

          {/* Red trash button: deletes this level and goes back. */}
          <Pressable
            disabled={!INDICATORS_AVAILABLE}
            onPress={handleRemoveLevel}
            hitSlop={16}
            style={[styles.headerBackBtn, !INDICATORS_AVAILABLE && styles.lockedControl]}
          >
            <Ionicons name="trash-outline" size={22} color={T.trading.sell.primary} />
          </Pressable>
        </View>

        {!INDICATORS_AVAILABLE ? (
          <View style={styles.lockedBanner}>
            <Ionicons name="lock-closed-outline" size={16} color={T.accent} style={styles.lockedBannerIcon} />
            <View style={styles.lockedBannerBody}>
              <Text style={styles.lockedBannerTitle}>{t(INDICATORS_LOCKED_TITLE)}</Text>
              <Text style={styles.lockedBannerMessage}>{t(INDICATORS_LOCKED_MESSAGE)}</Text>
            </View>
          </View>
        ) : null}

        {/* The scrolling list of cards. Taps on rows work even while the keyboard is open. */}
        <ScrollView
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'} contentContainerStyle={{ paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
          {/* "Level" card: the value and the description rows. Tapping a row opens the edit box. */}
          <SectionHeader title={t('Level')} isDark={isDark} />
          <Card isDark={isDark}>
            {/* Value row: shows the number; tapping opens the box with the current value. */}
            <Row
              label={t('Value')}
              rightText={String(level.value)}
              onPress={() => handleOpenEdit('value', String(level.value))}
              T={T}
              isDark={isDark}
            />
            <Separator isDark={isDark} />

            {/* Description row: tapping opens the box with the current description. */}
            <Row
              label={t('Description')}

              // Show a dash when there is no description.
              rightText={level.description || '—'}
              onPress={() => handleOpenEdit('description', level.description)}
              T={T}
              isDark={isDark}
            />
          </Card>

          {/* "Preview" card: a sample of the line as it will look. */}
          <SectionHeader title={t('Preview')} isDark={isDark} />
          <Card isDark={isDark}>
            <View style={styles.previewRow}>
              <LinePreview
                color={level.color}
                style={level.style}
                width={level.width}
                previewWidth={180}
              />
            </View>
          </Card>

          {/* "Color" card: one square per color in the MT5 palette. Tapping a square sets the
              color. */}
          <SectionHeader title={t('Color')} isDark={isDark} />
          <Card isDark={isDark}>
            <View style={styles.colorGrid}>
              {MT5_COLOR_PALETTE.map((c) => {
                // Is this the level's current color? (Compared without upper/lower case.)
                const selected = c.toLowerCase() === level.color.toLowerCase();

                return (
                  <Pressable
                    key={c}
                    disabled={!INDICATORS_AVAILABLE}
                    onPress={() => handleUpdateLevel({ color: c })}
                    style={[
                      styles.colorCell,
                      { backgroundColor: c },
                      selected && styles.colorCellSelected,
                      !INDICATORS_AVAILABLE && styles.lockedControl,
                    ]}
                  >
                    {/* The chosen color shows a check mark, black on light colors and white on dark
                        colors. */}
                    {selected && (
                      <Ionicons
                        name="checkmark"
                        size={16}
                        color={isLight(c) ? '#000' : '#FFF'}
                      />
                    )}
                  </Pressable>
                );
              })}
            </View>
          </Card>

          {/* "Style" card: one row per line style with a small sample and a check mark on the
              chosen one. */}
          <SectionHeader title={t('Style')} isDark={isDark} />
          <Card isDark={isDark}>
            {LINE_STYLE_OPTIONS.map((opt, idx) => (
              <View key={opt.value}>
                {/* One style row: its name on the left; on the right a sample line in that style
                    and, for the chosen style, a green check mark. */}
                <Row
                  label={t(opt.label)}
                  rightNode={
                    <>
                      <LinePreview color={level.color} style={opt.value as LineStyle} width={level.width} />
                      {level.style === opt.value && (
                        <Ionicons name="checkmark" size={18} color={T.trading.buy.primary} />
                      )}
                    </>
                  }

                  // Tapping the row sets this style. No arrow on the right, because the row does
                  // not open a screen.
                  onPress={() => handleUpdateLevel({ style: opt.value as LineStyle })}
                  T={T}
                  isDark={isDark}
                  showChevron={false}
                />

                {/* A thin line between rows, but not after the last row. */}
                {idx < LINE_STYLE_OPTIONS.length - 1 && <Separator isDark={isDark} />}
              </View>
            ))}
          </Card>

          {/* "Width" card: one row per width (1 to 5 pt) with a sample and a check mark on the
              chosen one. */}
          <SectionHeader title={t('Width')} isDark={isDark} />
          <Card isDark={isDark}>
            {WIDTHS.map((w, idx) => (
              <View key={w}>
                {/* One width row: for example "2 pt", a sample line at that width, and a check mark
                    if chosen. */}
                <Row
                  label={`${w} pt`}
                  rightNode={
                    <>
                      <LinePreview color={level.color} style={level.style} width={w} />
                      {level.width === w && (
                        <Ionicons name="checkmark" size={18} color={T.trading.buy.primary} />
                      )}
                    </>
                  }

                  // Tapping the row sets this width.
                  onPress={() => handleUpdateLevel({ width: w })}
                  T={T}
                  isDark={isDark}
                  showChevron={false}
                />

                {/* A thin line between rows, but not after the last row. */}
                {idx < WIDTHS.length - 1 && <Separator isDark={isDark} />}
              </View>
            ))}
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Pop-up box to type the value or the description. Mounted only while an edit is in progress.
          The Android back button closes it without saving. */}
      {edit !== null ? (
      <Modal
        visible
        transparent
        animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
        {...OVERLAY_MODAL_PROPS}
        onRequestClose={() => setEdit(null)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={styles.modalKeyboardAvoid}
        >
          {/* Tapping the dark area around the box closes it without saving. */}
          <Pressable style={styles.modalBackdrop} onPress={() => setEdit(null)}>
            {/* The box itself. Taps inside it do not reach the dark area, so they do not close it. */}
            <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
              {/* Title: "Value" or "Description". */}
              <Text style={styles.modalTitle}>
                {edit?.field === 'value' ? t('Value') : t('Description')}
              </Text>

              {/* The text field. It opens the keyboard at once and selects the old text. For the
                  value it shows a number keyboard. Pressing "done" on the keyboard saves. */}
              <TextInput
                style={styles.modalInput}
                value={edit?.value ?? ''}

                // Keep the typed text in the remembered edit value while the user types.
                onChangeText={(text) =>
                  setEdit((prev) => (prev ? { ...prev, value: text } : prev))
                }
                keyboardType={edit?.field === 'value' ? 'numbers-and-punctuation' : 'default'}
                autoFocus
                selectTextOnFocus
                onSubmitEditing={commitEdit}
                returnKeyType="done"
                placeholderTextColor={isDark ? '#475569' : '#94A3B8'}
              />

              {/* Cancel closes without saving. */}
              <View style={styles.modalActions}>
                <Pressable style={styles.modalBtn} onPress={() => setEdit(null)}>
                  <Text style={styles.modalBtnText}>{t('Cancel')}</Text>
                </Pressable>

                {/* OK saves and closes. */}
                <Pressable style={[styles.modalBtn, styles.modalBtnPrimary]} onPress={commitEdit}>
                  <Text style={[styles.modalBtnText, styles.modalBtnTextPrimary]}>{t('OK')}</Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>
      ) : null}
    </Screen>
  );
}

// Tells if a color like "#RRGGBB" is light, using the usual brightness formula (green counts most,
// blue least). Used to pick a readable check mark color.
function isLight(hex: string): boolean {
  const h = hex.replace('#', '');

  // Not a 6-digit color: treat it as dark.
  if (h.length !== 6) return false;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);

  return (r * 0.299 + g * 0.587 + b * 0.114) > 186;
}

// All styles for this screen. They depend on the background color, dark mode and theme tokens.
function makeStyles(bgColor: string, isDark: boolean, T: ThemeColors) {
  const textColor = T.text;
  return StyleSheet.create({
    // The whole screen background.
    screen: {
      flex: 1,
      backgroundColor: bgColor,
    },

    // The top bar: a row with a thin line under it.
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: bgColor,
    },

    // The fixed-size box for the back and trash buttons.
    headerBackBtn: {
      width: 40,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The centered title area and the title text.
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      color: textColor,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
    },

    lockedControl: {
      opacity: 0.45,
    },

    lockedBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      marginHorizontal: 14,
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      backgroundColor: isDark ? T.glass2 : '#FFFFFF',
      borderColor: isDark ? T.border : '#E3E8F0',
    },

    lockedBannerIcon: {
      marginTop: 2,
    },

    lockedBannerBody: {
      flex: 1,
      gap: 2,
    },

    lockedBannerTitle: {
      color: textColor,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      lineHeight: LINE_HEIGHT.sm,
    },

    lockedBannerMessage: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: LINE_HEIGHT.xs,
    },

    modalKeyboardAvoid: {
      flex: 1,
    },

    // The line sample in the "Preview" card.
    previewRow: {
      alignItems: 'center',
      paddingVertical: 18,
    },

    // The color grid: squares wrap onto new rows.
    colorGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      padding: 12,
    },

    // One color square with a light border.
    colorCell: {
      width: 40,
      height: 40,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.1)',
      alignItems: 'center',
      justifyContent: 'center',
    },

    // The chosen square gets a thicker blue border.
    colorCellSelected: {
      borderWidth: 2,
      borderColor: '#3B82F6',
    },

    // The dark, see-through area behind the pop-up box.
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },

    // The pop-up box itself.
    modalCard: {
      width: '100%',
      maxWidth: 360,
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderRadius: 14,
      padding: 20,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.10)' : '#EEF2F7',
    },

    // The box title.
    modalTitle: {
      color: textColor,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      marginBottom: 14,
    },

    // The text field inside the box.
    modalInput: {
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.12)' : '#E3E8F0',
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: FONT_SIZE.xl,
      color: textColor,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
    },

    // The row that holds Cancel and OK on the right.
    modalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 8,
      marginTop: 16,
    },

    // One button, and the blue look for the OK button.
    modalBtn: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 8,
    },

    modalBtnPrimary: {
      backgroundColor: '#3B82F6',
    },

    // Button text, and white text for the OK button.
    modalBtnText: {
      color: textColor,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    modalBtnTextPrimary: {
      color: '#FFFFFF',
    },
  });
}
