/**
 * Settings Feature UI: HelpScreen
 *
 * Professional FAQ-only help surface for RTX5 settings.
 */

import { Ionicons } from '@expo/vector-icons';
import { AppMenuIcon } from '../../ui/components/AppMenuIcon';
import { useIsFocused } from '@react-navigation/native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveOrDeferredThemeMode } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import { FastPressable } from '../../ui/components/FastPressable';
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { Screen } from '../../ui/components/Screen';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../ui/components/sidebarDrawerController';
import { GDark, GLight } from '../../ui/theme/glass';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { useTranslation } from '../../i18n/useTranslation';
import { makeHelpStyles, type HelpStyles } from './HelpScreen.styles';
import { HelpQuestionForm } from './HelpQuestionForm';
import {
  HELP_CATEGORY_FILTERS,
  HELP_HEADER,
  getHelpCategoryCounts,
  selectHelpFaqItems,
  type HelpFaqCategory,
  type HelpFaqItem,
} from './helpViewModel';

// Mount Help's static FAQ body — including every FAQ row and topic chip — in
// the retained host before it is selected so each reveal is already complete.
const HELP_BODY_PREWARM_DELAY_MS = 0;

const CATEGORY_ICONS: Record<HelpFaqCategory, keyof typeof Ionicons.glyphMap> = {
  All: 'grid-outline',
  Account: 'person-circle-outline',
  Trading: 'trending-up-outline',
  Charts: 'stats-chart-outline',
  Safety: 'shield-checkmark-outline',
};

/**
 * Provides support resources, FAQs, and contact methods for users needing assistance.
 */
export const HelpScreenInner = memo(function HelpScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  const insets = useSafeAreaInsets();
  const screenThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 800);
  const isDark = screenThemeMode === 'dark';
  const T = isDark ? GDark : GLight;
  const { t } = useTranslation();
  const hideActionSheet = useUIState((s) => s.hideActionSheet);
  const styles = useMemo(() => makeHelpStyles(T, isDark), [T, isDark]);
  const [selectedCategory, setSelectedCategory] = useState<HelpFaqCategory>('All');
  const [faqQuery, setFaqQuery] = useState('');
  const [expandedFaqId, setExpandedFaqId] = useState<string>('connect-account');
  const [questionFormOpen, setQuestionFormOpen] = useState(false);
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused, HELP_BODY_PREWARM_DELAY_MS,
  );

  const categoryCounts = useMemo(() => getHelpCategoryCounts(), []);
  const visibleFaqItems = useMemo(
    () => selectHelpFaqItems({ category: selectedCategory, query: faqQuery }),
    [faqQuery, selectedCategory],
  );

  // The FAQ rows and topic chips stay mounted in the hidden retained layer, so
  // a Settings/sidebar tap reveals the finished page instead of building the
  // list after the tap. Each visit still starts from the top of the page.
  const faqScrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (!isScreenFocused) {
      faqScrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [isScreenFocused]);

  const normalizedQuery = faqQuery.trim();
  const menuIconColor = isDark ? T.text : '#050505';
  const accentColor = isDark ? '#60A5FA' : '#0A6EEB';
  const mutedIconColor = isDark ? 'rgba(235,235,245,0.54)' : '#667085';

  /**
   * Opens the sidebar navigation drawer.
   */
  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  const updateVisibleSelection = useCallback((category: HelpFaqCategory, query: string) => {
    setExpandedFaqId(selectHelpFaqItems({ category, query })[0]?.id ?? '');
  }, []);

  /**
   * Filters the visible FAQ items based on the selected support category (e.g., Accounts, Trading, Security).
   */
  const handleSelectCategory = useCallback((category: HelpFaqCategory) => {
    setSelectedCategory(category);
    updateVisibleSelection(category, faqQuery);
  }, [faqQuery, updateVisibleSelection]);

  /**
   * Updates the search term state, actively filtering the FAQ list as the user types.
   */
  const handleChangeQuery = useCallback((query: string) => {
    setFaqQuery(query);
    updateVisibleSelection(selectedCategory, query);
  }, [selectedCategory, updateVisibleSelection]);

  /**
   * Clears the current search term, resetting the FAQ list to show all items.
   */
  const handleClearQuery = useCallback(() => {
    setFaqQuery('');
    updateVisibleSelection(selectedCategory, '');
  }, [selectedCategory, updateVisibleSelection]);

  return (
    <Screen noBottomInset style={styles.screen}>
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        <View style={styles.headerLeft}>
          <FastPressable
            onPress={handleOpenMenu}
            activateOnTouchStart={Platform.OS !== 'ios'}
            latencyLabel="help.menu"
            hitSlop={12}
            style={styles.menuButton}
            accessibilityRole="button"
            accessibilityLabel="Open menu"
          >
            <AppMenuIcon color={menuIconColor} />
          </FastPressable>
          <Text style={styles.headerTitle} numberOfLines={1}>{t('Help')}</Text>
        </View>
        <View style={styles.headerBadge}>
          <Ionicons name="help-buoy-outline" size={11} color={accentColor} />
          <Text style={styles.headerBadgeText}>{t('SUPPORT')}</Text>
        </View>
      </View>

      {routeBodyReady ? <ScrollView
        ref={faqScrollRef}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.summaryPanel}>
          <View style={styles.summaryTopRow}>
            <View style={styles.summaryIcon}>
              <Ionicons name="help-buoy-outline" size={22} color={accentColor} />
            </View>
            <View style={styles.summaryTitleWrap}>
              <Text style={styles.summaryLabel}>{t(HELP_HEADER.label)}</Text>
              <Text style={styles.summaryTitle}>{t(HELP_HEADER.title)}</Text>
            </View>
            <View style={styles.summaryStatPill}>
              <Text style={styles.summaryStatValue}>{categoryCounts.All}</Text>
              <Text style={styles.summaryStatLabel}>{t('Topics')}</Text>
            </View>
          </View>
          <Text style={styles.summaryBody}>{t(HELP_HEADER.body)}</Text>
          <View style={styles.searchBox}>
            <Ionicons name="search" size={16} color={accentColor} />
            <TextInput
              accessibilityLabel={t('Search FAQ')}
              value={faqQuery}
              onChangeText={handleChangeQuery}
              placeholder={t('Search FAQ')}
              placeholderTextColor={isDark ? T.textMuted : '#98A2B3'}
              style={styles.searchInput}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
            {faqQuery ? (
              <FastPressable
                onPress={handleClearQuery}
                latencyLabel="help.search.clear"
                hitSlop={8}
                style={styles.searchClear}
                accessibilityRole="button"
                accessibilityLabel="Clear FAQ search"
              >
                <Ionicons name="close-circle" size={16} color={isDark ? T.textMuted : '#667085'} />
              </FastPressable>
            ) : null}
          </View>
        </View>

        <FastPressable
          style={styles.questionOption}
          disabled
          accessibilityState={{ disabled: true }}
          latencyLabel="help.question.open"
          accessibilityRole="button"
          accessibilityLabel={t('Ask a question')}
        >
          <View style={styles.questionOptionIconWrap}>
            <Ionicons name="chatbubble-ellipses-outline" size={18} color={accentColor} />
          </View>
          <View style={styles.summaryTitleWrap}>
            <View style={styles.questionOptionHeaderRow}>
              <Text style={styles.questionOptionTitle}>{t('Ask a question')}</Text>
              <View style={styles.questionStatusBadge}>
                <Text style={styles.questionStatusBadgeText}>{t('FAQ Only')}</Text>
              </View>
            </View>
            <Text style={styles.questionOptionBody}>{t('Question submission is currently unavailable. Please use the FAQ.')}</Text>
          </View>
        </FastPressable>

        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRail}
        >
          {HELP_CATEGORY_FILTERS.map((category) => {
            const selected = category === selectedCategory;

            return (
              <FastPressable
                key={category}
                style={[styles.filterChip, selected && styles.filterChipActive]}
                onPress={() => handleSelectCategory(category)}
                latencyLabel={`help.filter.${category}`}
                accessibilityRole="button"
              >
                <Ionicons
                  name={CATEGORY_ICONS[category]}
                  size={13}
                  color={selected ? accentColor : mutedIconColor}
                />
                <Text style={[styles.filterChipText, selected && styles.filterChipTextActive]}>
                  {t(category)}
                </Text>
                <Text style={[styles.filterChipCount, selected && styles.filterChipCountActive]}>
                  {categoryCounts[category]}
                </Text>
              </FastPressable>
            );
          })}
        </ScrollView>

        <View style={styles.listHeader}>
          <View style={styles.listHeaderCopy}>
            <Text style={styles.listEyebrow}>
              {selectedCategory === 'All' ? t('FAQ Library') : `${t(selectedCategory)} ${t('FAQ')}`}
            </Text>
            <Text style={styles.listTitle}>
              {normalizedQuery ? t('Search results') : t('Frequently asked questions')}
            </Text>
          </View>
          <View style={styles.resultPill}>
            <Text style={styles.resultPillText}>
              {visibleFaqItems.length}
            </Text>
          </View>
        </View>

        <View style={styles.faqList}>
          {visibleFaqItems.length > 0 ? visibleFaqItems.map((item) => (
            <FaqRow
              key={item.id}
              item={item}
              expanded={item.id === expandedFaqId}
              styles={styles}
              iconColor={accentColor}
              onToggle={() => setExpandedFaqId((current) => (current === item.id ? '' : item.id))}
            />
          )) : (
            <View style={styles.emptyPanel}>
              <View style={styles.emptyIcon}>
                <Ionicons name="search-outline" size={22} color={accentColor} />
              </View>
              <Text style={styles.emptyTitle}>{t('No FAQ found')}</Text>
              <Text style={styles.emptyBody}>{t('Change the keyword or topic filter.')}</Text>
            </View>
          )}
        </View>
      </ScrollView> : <View style={styles.scroll} />}

      {questionFormOpen && isScreenFocused ? (
        <HelpQuestionForm
          visible
          onClose={() => setQuestionFormOpen(false)}
        />
      ) : null}

    </Screen>
  );
});

export function HelpScreen() {
  const isScreenFocused = useIsFocused();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused);
  return <HelpScreenInner isScreenFocused={deferredScreenFocused} />;
}

/**
 * A collapsible UI component representing a single Frequently Asked Question and its detailed answer.
 */
function FaqRow({
  item,
  expanded,
  styles,
  iconColor,
  onToggle,
}: {
  item: HelpFaqItem;
  expanded: boolean;
  styles: HelpStyles;
  iconColor: string;
  onToggle: () => void;
}) {
  const { t } = useTranslation();

  return (
    <FastPressable
      style={[styles.faqRow, expanded && styles.faqRowExpanded]}
      onPress={onToggle}
      latencyLabel={`help.faq.${item.id}`}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
    >
      <View style={styles.faqQuestionRow}>
        <View style={[styles.faqIcon, expanded && styles.faqIconExpanded]}>
          <Ionicons name={item.icon} size={18} color={iconColor} />
        </View>
        <View style={styles.faqQuestionContent}>
          <Text style={styles.faqCategory}>{t(item.category)}</Text>
          <Text style={styles.faqQuestion}>{item.question}</Text>
        </View>
        <View style={[styles.faqChevronWrap, expanded && styles.faqChevronWrapExpanded]}>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={iconColor} />
        </View>
      </View>
      {expanded ? (
        <View style={styles.answerPanel}>
          <Text style={styles.answerText}>{item.answer}</Text>
        </View>
      ) : null}
    </FastPressable>
  );
}
