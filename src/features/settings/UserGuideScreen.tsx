// =============================================================================
// FILE: src/features/settings/UserGuideScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the in-app User Guide manual inside Settings. Shows an overview hero
// banner with chapter/tip counters, a horizontal row of topic filter chips,
// detailed walkthrough cards for every major app area (Quotes, Charts, Trade,
// History, Calendar & Journal, Accounts, Settings, Safety), and a legal notice.
//
// HOW IT WORKS:
// - Keeps the static guide shell pre-warmed inside a retained screen layer so
//   tapping User Guide in the sidebar opens immediately, while deferring heavy
//   chapter list rendering until the screen is focused.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { AppMenuIcon } from '../../ui/components/AppMenuIcon';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';
import Constants from 'expo-constants';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveOrDeferredThemeMode, useIsDarkTheme } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import { Screen } from '../../ui/components/Screen';
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { FastPressable } from '../../ui/components/FastPressable';
import { IosSettingsStackBackButton } from '../../ui/components/IosSettingsStackBackButton';
import { AppLogo } from '../../ui/components/AppLogo';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../ui/components/sidebarDrawerController';
import { makeUserGuideStyles, type UserGuideStyles } from './UserGuideScreen.styles';
import { resolveSettingsRowIconTheme, SettingsVectorIcon } from './SettingsScreen/SettingsVectorIcons';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';
import { useTranslation } from '../../i18n/useTranslation';
import {
  GUIDE_FOOTER_NOTE,
  GUIDE_MANUAL_INTRO,
  GUIDE_MANUAL_SECTIONS,
  buildGuideSummary,
  type GuideManualSection,
} from './userGuideViewModel';

// Build the static manual in the retained host before it is selected so the
// first sidebar reveal is complete.
const USER_GUIDE_BODY_PREWARM_DELAY_MS = 0;

// Let the native Android/iOS Stack push settle before appending chapters 3-8 below the fold.
const USER_GUIDE_FOCUS_TRANSITION_DELAY_MS = 260;

/**
 * Displays tutorials, documentation, and user guides on how to use the trading platform.
 */
export const UserGuideScreenInner = memo(function UserGuideScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  const insets = useSafeAreaInsets();
  const routeParams = useLocalSearchParams<{ from?: string }>();
  const showIosStackBack = (Platform.OS === 'ios' || Platform.OS === 'android')
    && (routeParams.from === 'settings' || routeParams.from === 'about');
  const isDark = useIsDarkTheme();
  const bodyThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 880);
  const bodyIsDark = isScreenFocused ? isDark : bodyThemeMode === 'dark';
  const { t } = useTranslation();
  const hideActionSheet = useUIState((s) => s.hideActionSheet);

  // Separate header styles (always live-themed) from body styles (deferred while hidden for fast theme switches).
  const styles = useMemo(() => makeUserGuideStyles(isDark), [isDark]);
  const bodyStyles = useMemo(() => (bodyIsDark === isDark ? styles : makeUserGuideStyles(bodyIsDark)), [bodyIsDark, isDark, styles]);
  const summary = useMemo(() => buildGuideSummary(), []);
  const [selectedSectionId, setSelectedSectionId] = useState<string>('all');
  const [allSectionsReady, setAllSectionsReady] = useState(Platform.OS !== 'android');
  useEffect(() => {
    if (allSectionsReady) return undefined;
    const frameId = requestAnimationFrame(() => setAllSectionsReady(true));
    return () => cancelAnimationFrame(frameId);
  }, [allSectionsReady]);
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused, USER_GUIDE_BODY_PREWARM_DELAY_MS,
  );

  // On iOS and Android, UserGuideScreen runs as a pushed native Stack route (unmounted on pop),
  // so keep sections populated while sliding out instead of blanking mid-transition.
  const keepSectionsPopulated = isScreenFocused || Platform.OS === 'ios' || Platform.OS === 'android';

  // Only populate chapter cards while focused (or popping on iOS), narrowed to the selected topic chip (or all 8 chapters).
  const visibleSections = useMemo(() => {
    if (!keepSectionsPopulated) {
      return [];
    }

    if (selectedSectionId === 'all') {
      return (allSectionsReady && isScreenFocused) ? GUIDE_MANUAL_SECTIONS : GUIDE_MANUAL_SECTIONS.slice(0, 2);
    }

    return GUIDE_MANUAL_SECTIONS.filter((section) => section.id === selectedSectionId);
  }, [allSectionsReady, isScreenFocused, keepSectionsPopulated, selectedSectionId]);

  const menuIconColor = isDark ? '#F8FAFC' : '#050505';
  const bodySectionIconColor = bodyIsDark ? '#60A5FA' : '#0A6EEB';
  const bodyResolvedThemeMode: 'dark' | 'light' = bodyIsDark ? 'dark' : 'light';
  const appName = Constants.expoConfig?.name ?? 'RTX5';

  // Opens the app's left navigation drawer immediately and hides any lingering action sheet afterward.
  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  // Memoized scrollable manual body: editorial hero, high-contrast chapter pills, jewel-icon chapter cards, and quiet legal footnote.
  const guideBodyContent = useMemo(
    () => (
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        style={bodyStyles.scroll}
        contentContainerStyle={[
          bodyStyles.scrollContent,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: Math.max(24, insets.bottom + 24),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Flagship editorial hero card with theme-matched emblem and unified hairline stat bar */}
        <View style={bodyStyles.hero}>
          <View style={bodyStyles.heroTopRow}>
            <View style={bodyStyles.logoWrap}>
              <AppLogo style={bodyStyles.logo} resizeMode="contain" />
            </View>
            <View style={bodyStyles.heroIdentityCol}>
              <Text style={bodyStyles.heroEyebrow} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                {t('Platform Reference')}
              </Text>
              <AppNameTitle appName={appName} styles={bodyStyles} />
            </View>
          </View>

          <Text style={bodyStyles.introText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
            {GUIDE_MANUAL_INTRO.body}
          </Text>

          <View style={bodyStyles.summaryBar}>
            <SummaryStat
              value={summary.sectionCount}
              label={t('Sections')}
              styles={bodyStyles}
            />
            <View style={bodyStyles.summaryDivider} />
            <SummaryStat
              value={summary.bulletCount}
              label={t('Guide points')}
              styles={bodyStyles}
            />
            <View style={bodyStyles.summaryDivider} />
            <SummaryStat
              value={t(summary.localStateLabel)}
              label={t('Preferences')}
              compactValue
              styles={bodyStyles}
            />
          </View>
        </View>

        {/* High-contrast chapter filter pill bar */}
        <View style={bodyStyles.filterSection}>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={bodyStyles.filterScrollContent}
          >
            <FastPressable
              onPress={() => setSelectedSectionId('all')}
              latencyLabel="userGuide.filter.all"
              style={[
                bodyStyles.filterChip,
                { minHeight: 36 },
                selectedSectionId === 'all' && bodyStyles.filterChipActive,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: selectedSectionId === 'all' }}
            >
              <Text
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={[
                  bodyStyles.filterChipText,
                  selectedSectionId === 'all' && bodyStyles.filterChipTextActive,
                ]}
              >
                {t('All')} ({GUIDE_MANUAL_SECTIONS.length})
              </Text>
            </FastPressable>

            {(keepSectionsPopulated ? GUIDE_MANUAL_SECTIONS : []).map((section) => {
              const active = selectedSectionId === section.id;

              return (
                <FastPressable
                  key={section.id}
                  onPress={() => setSelectedSectionId(section.id)}
                  latencyLabel={`userGuide.filter.${section.id}`}
                  style={[bodyStyles.filterChip, { minHeight: 36 }, active && bodyStyles.filterChipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    style={[bodyStyles.filterChipText, active && bodyStyles.filterChipTextActive]}
                    numberOfLines={1}
                  >
                    {t(section.title)}
                  </Text>
                </FastPressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Filtered guide chapter cards with jewel-satin vector icons, summaries, and structured takeaways */}
        <View style={bodyStyles.guideList}>
          {visibleSections.map((section) => (
            <GuideSectionRow
              key={section.id}
              section={section}
              styles={bodyStyles}
              accentColor={bodySectionIconColor}
              themeMode={bodyResolvedThemeMode}
            />
          ))}
        </View>

        {/* Quiet editorial regulatory notice */}
        <View style={bodyStyles.footerCard}>
          <View style={bodyStyles.footerHeaderRow}>
            <Ionicons name="shield-checkmark-outline" size={14} color={bodySectionIconColor} />
            <Text style={bodyStyles.footerHeaderTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
              {t('Platform & Regulatory Notice')}
            </Text>
          </View>
          <Text style={bodyStyles.footerNote} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
            {GUIDE_FOOTER_NOTE}
          </Text>
        </View>
      </ScrollView>
    ),
    [
      appName,
      bodyResolvedThemeMode,
      bodySectionIconColor,
      bodyStyles,
      insets.bottom,
      insets.left,
      insets.right,
      keepSectionsPopulated,
      selectedSectionId,
      summary.bulletCount,
      summary.localStateLabel,
      summary.sectionCount,
      t,
      visibleSections,
    ],
  );

  return (
    <Screen noBottomInset style={styles.screen}>
      {/* Clean top navigation bar */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 0) + 8,
            paddingLeft: 18 + insets.left,
            paddingRight: 18 + insets.right,
          },
        ]}
      >
        <View style={styles.headerLeft}>
          {showIosStackBack ? (
            <IosSettingsStackBackButton
              color={menuIconColor}
              latencyLabel="userGuide.back"
              style={styles.menuButton}
            />
          ) : (
            <FastPressable
              onPress={handleOpenMenu}
              activateOnTouchStart={Platform.OS !== 'ios'}
              latencyLabel="userGuide.menu"
              hitSlop={12}
              style={styles.menuButton}
              accessibilityRole="button"
              accessibilityLabel="Open menu"
            >
              <AppMenuIcon color={menuIconColor} />
            </FastPressable>
          )}
          <Text style={styles.headerTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
            {t('User Guide')}
          </Text>
        </View>
      </View>

      {routeBodyReady ? guideBodyContent : <View style={styles.scroll} />}

    </Screen>
  );
});

// Route entry wrapper that lets the native push settle before appending chapters 3-8.
export function UserGuideScreen() {
  const isScreenFocused = useIsFocused();
  const transitionReady = useDeferredActiveFlag(
    isScreenFocused,
    Platform.OS === 'ios' || Platform.OS === 'android' ? USER_GUIDE_FOCUS_TRANSITION_DELAY_MS : 0,
  );
  const deferredScreenFocused = useNextFrameValue(transitionReady);
  return <UserGuideScreenInner isScreenFocused={deferredScreenFocused} />;
}

// Formats the app title inside the hero card, highlighting the trailing "5" in RTX5 with the brand gold accent.
function AppNameTitle({ appName, styles }: { appName: string; styles: UserGuideStyles }) {
  const accentMatch = appName.match(/^(.*?)(5)$/);

  if (!accentMatch) {
    return (
      <Text style={styles.heroTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>
        {appName}
      </Text>
    );
  }

  return (
    <Text style={styles.heroTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>
      {accentMatch[1]}
      <Text style={styles.heroAccent}>{accentMatch[2]}</Text>
      {' Mobile App'}
    </Text>
  );
}

// Clean hairline-separated metric column inside the hero stat bar.
function SummaryStat({
  value,
  label,
  compactValue = false,
  styles,
}: {
  value: number | string;
  label: string;
  compactValue?: boolean;
  styles: UserGuideStyles;
}) {
  return (
    <View style={styles.summaryStat}>
      <Text
        style={[styles.summaryValue, compactValue && styles.summaryValueCompact]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
      >
        {value}
      </Text>
      <Text style={styles.summaryLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
        {label}
      </Text>
    </View>
  );
}

// Single chapter card rendering its jewel-satin icon, category tag, chapter index, summary lead, and structured takeaways.
const GuideSectionRow = memo(function GuideSectionRow({
  section,
  styles,
  accentColor,
  themeMode,
}: {
  section: GuideManualSection;
  styles: UserGuideStyles;
  accentColor: string;
  themeMode: 'dark' | 'light';
}) {
  const { t } = useTranslation();
  const tileTheme = resolveSettingsRowIconTheme(section.icon, themeMode, {
    bg: '#2563EB',
    border: themeMode === 'dark' ? 'rgba(147, 197, 253, 0.28)' : 'rgba(37, 99, 235, 0.22)',
    glyph: '#FFFFFF',
  });

  return (
    <View style={styles.sectionRow}>
      <View style={styles.sectionContent}>
        <View style={styles.sectionHeader}>
          <View
            style={[
              styles.sectionIcon,
              { backgroundColor: tileTheme.bg, borderColor: tileTheme.border },
            ]}
          >
            <SettingsVectorIcon name={section.icon} size={19} color={tileTheme.glyph} />
          </View>
          <View style={styles.sectionTitleCol}>
            <Text style={styles.sectionTag} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
              {t(section.tag)}
            </Text>
            <Text style={styles.sectionTitle} numberOfLines={2} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>
              {t(section.title)}
            </Text>
          </View>
          <View style={styles.indexRail}>
            <Text style={styles.indexRailText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}>
              {section.index}
            </Text>
          </View>
        </View>

        <Text style={styles.sectionSummary} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
          {section.summary}
        </Text>

        <View style={styles.bulletList}>
          {section.bullets.map((bullet) => (
            <View key={bullet} style={styles.bulletRow}>
              <View style={styles.bulletBadge}>
                <Ionicons name="checkmark" size={11} color={accentColor} />
              </View>
              <Text style={styles.bulletText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
                {bullet}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
});
