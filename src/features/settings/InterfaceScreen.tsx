// =============================================================================
// FILE: src/features/settings/InterfaceScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the Settings -> Language Preference screen where users pick the
// app's interface language from the list of supported languages.
//
// HOW IT WORKS:
// - Uses an optimistic two-step update: when you tap a language, the checkmark
//   moves immediately via local state (`visualLanguage`), and then the global
//   Zustand language store (`useUserPreferences.setLanguage`) is updated after
//   that frame so app-wide translation re-renders never freeze the tap.
// - Pre-warms the language list inside the retained sidebar host so opening
//   Language Preference from Settings displays a finished list immediately.
// - Flushes any pending language save on unmount so navigating away quickly
//   never loses your choice.
//
// WORDS USED:
// - Optimistic update: Updating the visible checkmark right away on tap while
//   finishing the heavier app-wide state save on the next frame.
// - Retained host: Keeping this screen mounted behind Settings so navigating
//   into it is instant.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Settings -> Language Preference (Language picker)
 *
 * Selection is optimistic on the list (checkmark), then the global language
 * preference is committed after that paint so app-wide useTranslation()
 * re-renders do not steal the press frame.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { hideSidebarDestination } from '../../ui/components/sidebarDestinationHostController';
import { useTheme } from '../../ui/theme/useTheme';
import { GDark, GLight, ThemeColors } from '../../ui/theme/glass';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences, type LanguageCode } from '../../state/userPreferences';
import {
  SUPPORTED_LANGUAGES,
  normalizeLanguageCode,
  translate,
} from '../../i18n/translations';
import {
  cancelPendingLanguagePreferenceCommit,
  flushPendingLanguagePreferenceCommit,
  scheduleLanguagePreferenceCommit,
} from '../../i18n/languageCommit';
import { safeRouterBack } from '../../utils/navigation';
import { FONT_SIZE, FONT_WEIGHT, MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';

// Build the language list in the retained host before it is selected, so the
// Settings row reveals a finished page instead of mounting 15 rows after the tap.
const INTERFACE_LIST_PREWARM_DELAY_MS = 0;

// Paint the visible first screenful (9 languages) on Frame 0 during the native push
// transition and append the remaining below-the-fold rows once the slide completes.
const INTERFACE_BELOW_FOLD_DEFER_MS = 260;
const INTERFACE_INITIAL_VISIBLE_ROWS = 9;

/**
 * Allows the user to customize the application's UI language.
 * Route entry point — body lives in InterfaceScreenInner for the sidebar host.
 */
export function InterfaceScreen() {
  const isScreenFocused = useIsFocused();
  return <InterfaceScreenInner isScreenFocused={isScreenFocused} />;
}

type LanguageRowProps = {
  code: LanguageCode;
  nativeName: string;
  englishName: string;
  selected: boolean;
  styles: ReturnType<typeof makeStyles>;
  accentColor: string;
  onSelect: (code: LanguageCode) => void;
};

// Memoized row for a single selectable language (native name, English name, and checkmark).
const LanguageRow = memo(function LanguageRow({
  code,
  nativeName,
  englishName,
  selected,
  styles,
  accentColor,
  onSelect,
}: LanguageRowProps) {
  return (
    // Select only when the finger lifts without dragging. Firing on touch-down
    // picked a language whenever a scroll started on top of a row.
    <Pressable
      onPress={() => onSelect(code)}
      latencyBudgetMs={32}
      latencyLabel={`interface.language.${code}`}
      unstable_pressDelay={0}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={styles.row}
    >
      <View style={styles.rowText}>
        <Text style={styles.nativeName}>{nativeName}</Text>
        <Text style={styles.englishName}>{englishName}</Text>
      </View>
      {selected ? <Ionicons name="checkmark" size={22} color={accentColor} /> : null}
    </Pressable>
  );
}, (prev, next) => (
  prev.selected === next.selected
  && prev.styles === next.styles
  && prev.accentColor === next.accentColor
  && prev.onSelect === next.onSelect
  && prev.nativeName === next.nativeName
  && prev.englishName === next.englishName
  && prev.code === next.code
));

// Main Language Preference view shared by both the Expo Router screen and the retained host.
export const InterfaceScreenInner = memo(function InterfaceScreenInner({
  isScreenFocused,
}: {
  isScreenFocused: boolean;
}) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // Read store language without useTranslation() so this screen is not forced
  // through the shared t() callback identity churn on every language field tick.
  const storedLanguage = useUserPreferences((s) => s.language);
  const setStoredLanguage = useUserPreferences((s) => s.setLanguage);
  const language = normalizeLanguageCode(storedLanguage);
  const [visualLanguage, setVisualLanguage] = useState<LanguageCode>(language);

  // Prewarmed while hidden like the other retained destinations. Focus always
  // wins, so a visit before the idle prewarm still mounts the list in its
  // first focused render (never a blank body).
  const retainedListReady = useRetainedRouteContentReady(
    isScreenFocused, INTERFACE_LIST_PREWARM_DELAY_MS,
  );

  const showLanguageList = isScreenFocused || retainedListReady;
  const [allLanguagesReady, setAllLanguagesReady] = useState(
    Platform.OS !== 'android' && Platform.OS !== 'ios',
  );
  useEffect(() => {
    if (allLanguagesReady || !isScreenFocused) {
      return undefined;
    }
    const timerId = setTimeout(() => {
      setAllLanguagesReady(true);
    }, INTERFACE_BELOW_FOLD_DEFER_MS);
    return () => clearTimeout(timerId);
  }, [allLanguagesReady, isScreenFocused]);

  // The retained list keeps its scroll offset; each visit starts at the top.
  const languageListRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (!isScreenFocused) {
      languageListRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [isScreenFocused]);

  const styles = useMemo(() => makeStyles(T, isDark, insets.top), [T, isDark, insets.top]);
  const accentColor = T.accent ?? '#2563EB';

  // Section title follows optimistic language without waiting on the store.
  const sectionLabel = useMemo(
    () => translate('Select language', visualLanguage),
    [visualLanguage],
  );

  useEffect(() => {
    setVisualLanguage(language);
  }, [language]);

  useEffect(() => () => {
    // Leaving the screen must still persist the last tapped language.
    flushPendingLanguagePreferenceCommit();
  }, []);

  // Stable handler so unselected rows do not re-render when only the tick moves.
  const visualLanguageRef = useRef(visualLanguage);
  visualLanguageRef.current = visualLanguage;
  const languageRef = useRef(language);
  languageRef.current = language;

  const handleLanguagePress = useCallback((nextLanguage: LanguageCode) => {
    if (visualLanguageRef.current === nextLanguage && languageRef.current === nextLanguage) {
      return;
    }

    // 1) Paint the checkmark in this turn only (local state).
    setVisualLanguage(nextLanguage);

    if (languageRef.current === nextLanguage) {
      cancelPendingLanguagePreferenceCommit();
      return;
    }

    // 2) After this frame, commit the preference. That notifies every
    // useTranslation() consumer app-wide; doing it here freezes the list.
    scheduleLanguagePreferenceCommit(nextLanguage, (code) => {
      setStoredLanguage(code);
    });
  }, [setStoredLanguage]);

  const closeInterfaceScreen = useCallback(() => {
    if (hideSidebarDestination()) {
      return;
    }

    safeRouterBack(router, '/(tabs)/settings');
  }, []);

  return (
    <Screen style={isDark ? { backgroundColor: '#121212' } : undefined}>
      <View style={styles.header}>
        <Pressable
          onPress={closeInterfaceScreen}
          activateOnPressIn
          activateOnTouchStart
          latencyLabel="interface.back"
          latencyBudgetMs={50}
          unstable_pressDelay={0}
          hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
          style={styles.backBtn}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </Pressable>
        <Text
          style={styles.headerTitle}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
        >
          {translate('Language', visualLanguage)}
        </Text>
        <View style={{ width: 40 }} />
      </View>

      {showLanguageList ? (
        <>
          <Text style={styles.sectionLabel}>{sectionLabel}</Text>

          <ScrollView
            ref={languageListRef}
            removeClippedSubviews={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {SUPPORTED_LANGUAGES.map((item, index) => (
              !allLanguagesReady && index >= INTERFACE_INITIAL_VISIBLE_ROWS ? null : (
                <LanguageRow
                  key={item.code}
                  code={item.code}
                  nativeName={item.nativeName}
                  englishName={item.englishName}
                  selected={item.code === visualLanguage}
                  styles={styles}
                  accentColor={accentColor}
                  onSelect={handleLanguagePress}
                />
              )
            ))}
          </ScrollView>
        </>
      ) : <View style={styles.inactiveBody} />}
    </Screen>
  );
});

const INTERFACE_STYLES_CACHE = new Map<string, ReturnType<typeof buildInterfaceStyles>>();
const MAX_INTERFACE_STYLES_CACHE = 4;

// Returns cached light/dark styles keyed by theme and top safe-area inset.
function makeStyles(T: ThemeColors, isDark: boolean, safeTop: number) {
  if ((isDark && T === GDark) || (!isDark && T === GLight)) {
    const key = `${isDark ? 'dark' : 'light'}:${safeTop}`;
    const cached = INTERFACE_STYLES_CACHE.get(key);
    if (cached) {
      return cached;
    }

    const created = buildInterfaceStyles(T, isDark, safeTop);
    if (INTERFACE_STYLES_CACHE.size >= MAX_INTERFACE_STYLES_CACHE) {
      const oldestKey = INTERFACE_STYLES_CACHE.keys().next().value;
      if (oldestKey !== undefined) INTERFACE_STYLES_CACHE.delete(oldestKey);
    }
    INTERFACE_STYLES_CACHE.set(key, created);

    return created;
  }

  return buildInterfaceStyles(T, isDark, safeTop);
}

function buildInterfaceStyles(T: ThemeColors, isDark: boolean, safeTop: number) {
  return StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: safeTop + 8,
      paddingBottom: 12,
      backgroundColor: isDark ? '#121212' : T.bg,
    },

    backBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: T.glass1,
    },

    headerTitle: {
      flex: 1,
      textAlign: 'center',
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.uiSemibold,
      color: T.text,
    },
    headerTitleSpacer: { flex: 1 },
    inactiveBody: { flex: 1 },
    sectionLabel: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 1,
      color: T.textMuted,
      textTransform: 'uppercase',
      paddingHorizontal: 20,
      paddingVertical: 12,
    },

    listContent: { paddingHorizontal: 16, paddingBottom: 40 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 14,
      paddingHorizontal: 16,
      backgroundColor: isDark ? T.glass2 : T.glass1,
      borderRadius: 12,
      marginVertical: 4,
      borderWidth: 1,
      borderColor: T.border,
    },

    rowText: { flex: 1 },
    nativeName: { fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, color: T.text },
    englishName: { fontSize: FONT_SIZE.sm, color: T.textMuted, marginTop: 2 },
  });
}
