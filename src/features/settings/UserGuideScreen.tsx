/**
 * Settings Feature UI: UserGuideScreen
 *
 * About-screen user guide destination for the RTX5 mobile app.
 */

import { Ionicons } from '@expo/vector-icons';
import { AppMenuIcon } from '../../ui/components/AppMenuIcon';
import { useIsFocused } from '@react-navigation/native';
import Constants from 'expo-constants';
import { memo, useCallback, useMemo, useState } from 'react';
import { ScrollView, Text, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import { Screen } from '../../ui/components/Screen';
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { FastPressable } from '../../ui/components/FastPressable';
import { AppLogo } from '../../ui/components/AppLogo';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../ui/components/sidebarDrawerController';
import { makeUserGuideStyles, type UserGuideStyles } from './UserGuideScreen.styles';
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
  const isDark = useIsDarkTheme();
  const { t } = useTranslation();
  const hideActionSheet = useUIState((s) => s.hideActionSheet);
  const styles = useMemo(() => makeUserGuideStyles(isDark), [isDark]);
  const summary = useMemo(() => buildGuideSummary(), []);
  const [selectedSectionId, setSelectedSectionId] = useState<string>('all');
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused, USER_GUIDE_BODY_PREWARM_DELAY_MS,
  );
  const visibleSections = useMemo(() => {
    if (!isScreenFocused) {
      return GUIDE_MANUAL_SECTIONS.slice(0, 2);
    }
    if (selectedSectionId === 'all') {
      return GUIDE_MANUAL_SECTIONS;
    }
    return GUIDE_MANUAL_SECTIONS.filter((section) => section.id === selectedSectionId);
  }, [isScreenFocused, selectedSectionId]);
  const menuIconColor = isDark ? '#F8FAFC' : '#050505';
  const sectionIconColor = isDark ? '#60A5FA' : '#0A6EEB';
  const appName = Constants.expoConfig?.name ?? 'RTX5';
  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  return (
    <Screen noBottomInset style={styles.screen}>
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        <View style={styles.headerLeft}>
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
          <Text style={styles.headerTitle} numberOfLines={1}>{t('User Guide')}</Text>
        </View>
        <View style={styles.headerBadge}>
          <Ionicons name="book-outline" size={11} color={sectionIconColor} />
          <Text style={styles.headerBadgeText}>{t('MANUAL')}</Text>
        </View>
      </View>

      {routeBodyReady ? <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <View style={styles.heroTopRow}>
            <View style={styles.logoWrap}>
              <AppLogo style={styles.logo} resizeMode="contain" />
            </View>
            <View style={styles.heroIdentityCol}>
              <AppNameTitle appName={appName} styles={styles} />
              <Text style={styles.heroSubtitle} numberOfLines={1}>
                {t(GUIDE_MANUAL_INTRO.subtitle)} {'•'} {t('Platform Reference')}
              </Text>
            </View>
          </View>

          <Text style={styles.introText}>{GUIDE_MANUAL_INTRO.body}</Text>

          <View style={styles.summaryRow}>
            <SummaryCard
              icon="layers-outline"
              value={summary.sectionCount}
              label={t('Sections')}
              iconColor={sectionIconColor}
              styles={styles}
            />
            <SummaryCard
              icon="checkmark-done-circle-outline"
              value={summary.bulletCount}
              label={t('Guide points')}
              iconColor={sectionIconColor}
              styles={styles}
            />
            <SummaryCard
              icon="phone-portrait-outline"
              value={t(summary.localStateLabel)}
              label={t('Preferences')}
              iconColor={sectionIconColor}
              styles={styles}
            />
          </View>
        </View>

        <View style={styles.filterSection}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScrollContent}
          >
            <FastPressable
              onPress={() => setSelectedSectionId('all')}
              latencyLabel="userGuide.filter.all"
              style={[
                styles.filterChip,
                selectedSectionId === 'all' && styles.filterChipActive,
              ]}
              accessibilityRole="button"
            >
              <Ionicons
                name="grid-outline"
                size={12}
                color={selectedSectionId === 'all' ? sectionIconColor : (isDark ? 'rgba(235,235,245,0.54)' : '#64748B')}
              />
              <Text
                style={[
                  styles.filterChipText,
                  selectedSectionId === 'all' && styles.filterChipTextActive,
                ]}
              >
                {t('All')} ({GUIDE_MANUAL_SECTIONS.length})
              </Text>
            </FastPressable>

            {GUIDE_MANUAL_SECTIONS.map((section) => {
              const active = selectedSectionId === section.id;
              return (
                <FastPressable
                  key={section.id}
                  onPress={() => setSelectedSectionId(section.id)}
                  latencyLabel={`userGuide.filter.${section.id}`}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  accessibilityRole="button"
                >
                  <Ionicons
                    name={section.icon}
                    size={12}
                    color={active ? sectionIconColor : (isDark ? 'rgba(235,235,245,0.54)' : '#64748B')}
                  />
                  <Text
                    style={[styles.filterChipText, active && styles.filterChipTextActive]}
                    numberOfLines={1}
                  >
                    {t(section.title)}
                  </Text>
                </FastPressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.guideList}>
          {visibleSections.map((section) => (
            <GuideSectionRow
              key={section.id}
              section={section}
              styles={styles}
              iconColor={sectionIconColor}
            />
          ))}
        </View>

        <View style={styles.footerCard}>
          <View style={styles.footerHeaderRow}>
            <Ionicons name="shield-checkmark-outline" size={15} color={sectionIconColor} />
            <Text style={styles.footerHeaderTitle}>{t('Platform & Regulatory Notice')}</Text>
          </View>
          <Text style={styles.footerNote}>{GUIDE_FOOTER_NOTE}</Text>
        </View>
      </ScrollView> : <View style={styles.scroll} />}

    </Screen>
  );
});

export function UserGuideScreen() {
  const isScreenFocused = useIsFocused();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused);
  return <UserGuideScreenInner isScreenFocused={deferredScreenFocused} />;
}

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
      >
        {value}
      </Text>
      <Text style={styles.summaryLabel} numberOfLines={1}>{label}</Text>
    </View>
  );
}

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

        <View style={styles.sectionSummaryWrap}>
          <Text style={styles.sectionSummary}>{section.summary}</Text>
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
