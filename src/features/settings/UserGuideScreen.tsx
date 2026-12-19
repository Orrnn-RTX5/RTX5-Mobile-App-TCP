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
import { MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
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
      return allSectionsReady ? GUIDE_MANUAL_SECTIONS : GUIDE_MANUAL_SECTIONS.slice(0, 2);
    }

    return GUIDE_MANUAL_SECTIONS.filter((section) => section.id === selectedSectionId);
  }, [allSectionsReady, keepSectionsPopulated, selectedSectionId]);

  const menuIconColor = isDark ? '#F8FAFC' : '#050505';
  const sectionIconColor = isDark ? '#60A5FA' : '#0A6EEB';
  const bodySectionIconColor = bodyIsDark ? '#60A5FA' : '#0A6EEB';
  const appName = Constants.expoConfig?.name ?? 'RTX5';

  // Opens the app's left navigation drawer immediately and hides any lingering action sheet afterward.
  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  // Memoized scrollable manual body: intro hero, topic chip rail, filtered chapter cards, and footer disclaimer.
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
        {/* Intro hero card with app logo, manual overview, and 3 summary counters */}
        <View style={bodyStyles.hero}>
          <View style={bodyStyles.heroTopRow}>
            <View style={bodyStyles.logoWrap}>
              <AppLogo style={bodyStyles.logo} resizeMode="contain" />
            </View>
            <View style={bodyStyles.heroIdentityCol}>
              <AppNameTitle appName={appName} styles={bodyStyles} />
              <Text style={bodyStyles.heroSubtitle} numberOfLines={1}>
                {t(GUIDE_MANUAL_INTRO.subtitle)} {'•'} {t('Platform Reference')}
              </Text>
            </View>
          </View>

          <Text style={bodyStyles.introText}>{GUIDE_MANUAL_INTRO.body}</Text>

          <View style={bodyStyles.summaryRow}>
            <SummaryCard
              icon="layers-outline"
              value={summary.sectionCount}
              label={t('Sections')}
              iconColor={bodySectionIconColor}
              styles={bodyStyles}
            />
            <SummaryCard
              icon="checkmark-done-circle-outline"
              value={summary.bulletCount}
              label={t('Guide points')}
              iconColor={bodySectionIconColor}
              styles={bodyStyles}
            />
            <SummaryCard
              icon="phone-portrait-outline"
              value={t(summary.localStateLabel)}
              label={t('Preferences')}
              iconColor={bodySectionIconColor}
              styles={bodyStyles}
            />
          </View>
        </View>

        {/* Horizontal topic filter bar allowing quick jumps to any single chapter */}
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
            >
              <Ionicons
                name="grid-outline"
                size={12}
                color={selectedSectionId === 'all' ? bodySectionIconColor : (bodyIsDark ? 'rgba(235,235,245,0.54)' : '#64748B')}
              />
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
                >
                  <Ionicons
                    name={section.icon}
                    size={12}
                    color={active ? bodySectionIconColor : (bodyIsDark ? 'rgba(235,235,245,0.54)' : '#64748B')}
                  />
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

        {/* Filtered guide chapter cards with bulleted walkthrough tips */}
        <View style={bodyStyles.guideList}>
          {visibleSections.map((section) => (
            <GuideSectionRow
              key={section.id}
              section={section}
              styles={bodyStyles}
              iconColor={bodySectionIconColor}
            />
          ))}
        </View>

        {/* Bottom disclaimer clarifying that the guide is informational and not financial advice */}
        <View style={bodyStyles.footerCard}>
          <View style={bodyStyles.footerHeaderRow}>
            <Ionicons name="shield-checkmark-outline" size={15} color={bodySectionIconColor} />
            <Text style={bodyStyles.footerHeaderTitle}>{t('Platform & Regulatory Notice')}</Text>
          </View>
          <Text style={bodyStyles.footerNote}>{GUIDE_FOOTER_NOTE}</Text>
        </View>
      </ScrollView>
    ),
    [
      appName,
      bodyIsDark,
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
      {/* Sticky header bar with sidebar drawer trigger, screen title, and MANUAL badge */}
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
          <Text style={styles.headerTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t('User Guide')}</Text>
        </View>
        <View style={styles.headerBadge}>
          <Ionicons name="book-outline" size={11} color={sectionIconColor} />
          <Text style={styles.headerBadgeText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t('MANUAL')}</Text>
        </View>
      </View>

      {routeBodyReady ? guideBodyContent : <View style={styles.scroll} />}

    </Screen>
  );
});

// Route entry wrapper that defers focus updates by one frame to keep navigation animations smooth.
export function UserGuideScreen() {
  const isScreenFocused = useIsFocused();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused);
  return <UserGuideScreenInner isScreenFocused={deferredScreenFocused} />;
}

// Formats the app title inside the hero card, highlighting the trailing "5" in RTX5 with the accent color.
function AppNameTitle({ appName, styles }: { appName: string; styles: UserGuideStyles }) {
  const accentMatch = appName.match(/^(.*?)(5)$/);

  if (!accentMatch) {
    return <Text style={styles.heroTitle}>{appName}</Text>;
  }

  return (
    <Text style={styles.heroTitle} numberOfLines={1}>
      {accentMatch[1]}
      <Text style={styles.heroAccent}>{accentMatch[2]}</Text>
      {' Mobile App'}
    </Text>
  );
}

// Compact hero stat card displaying an icon, bold count/status value, and short caption.
function SummaryCard({
  icon,
  value,
  label,
  iconColor,
  styles,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  value: number | string;
  label: string;
  iconColor: string;
  styles: UserGuideStyles;
}) {
  return (
    <View style={styles.summaryCard}>
      <View style={styles.summaryIconWrap}>
        <Ionicons name={icon} size={12} color={iconColor} />
      </View>
      <Text
        style={styles.summaryValue}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.78}
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
      >
        {value}
      </Text>
      <Text style={styles.summaryLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{label}</Text>
    </View>
  );
}

// Single chapter card rendering its category tag, title, and bulleted tips.
function GuideSectionRow({
  section,
  styles,
  iconColor,
}: {
  section: GuideManualSection;
  styles: UserGuideStyles;
  iconColor: string;
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.sectionRow}>
      <View style={styles.sectionContent}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionIcon}>
            <Ionicons name={section.icon} size={19} color={iconColor} />
          </View>
          <View style={styles.sectionTitleCol}>
            <View style={styles.sectionTagRow}>
              <Text style={styles.sectionTag}>{t(section.tag)}</Text>
            </View>
            <Text style={styles.sectionTitle} numberOfLines={2}>{t(section.title)}</Text>
          </View>
        </View>

        <View style={styles.bulletList}>
          {section.bullets.map((bullet) => (
            <View key={bullet} style={styles.bulletRow}>
              <View style={styles.bulletDot} />
              <Text style={styles.bulletText}>{bullet}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
