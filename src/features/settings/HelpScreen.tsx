// =============================================================================
// FILE: src/features/settings/HelpScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the Help & FAQ screen inside Settings. Users can search FAQ items by
// keyword, filter by topic (All, Account, Trading, Charts, Safety) via the
// top-right header dropdown menu, and tap any question row to expand or
// collapse its answer.
//
// HOW IT WORKS:
// - Pre-mounts the static FAQ list inside a retained screen layer so opening
//   Help feels instant, then resets scroll position to the top between visits.
// - Delegates filtering and category counts to pure helpers in the view model.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { AppMenuIcon } from '../../ui/components/AppMenuIcon';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveOrDeferredThemeMode } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';
import { FastPressable } from '../../ui/components/FastPressable';
import { IosSettingsStackBackButton } from '../../ui/components/IosSettingsStackBackButton';
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { Screen } from '../../ui/components/Screen';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../ui/components/sidebarDrawerController';
import { GDark, GLight } from '../../ui/theme/glass';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';
import { useTranslation } from '../../i18n/useTranslation';
import { makeHelpStyles, type HelpStyles } from './HelpScreen.styles';
import { resolveSettingsRowIconTheme, SettingsVectorIcon } from './SettingsScreen/SettingsVectorIcons';
import {
  HELP_CATEGORY_FILTERS,
  getHelpCategoryCounts,
  selectHelpFaqItems,
  type HelpFaqCategory,
  type HelpFaqItem,
} from './helpViewModel';

// Mount Help's static FAQ body — including every FAQ row and topic chip — in
// the retained host before it is selected so each reveal is already complete.
const HELP_BODY_PREWARM_DELAY_MS = 0;

// Let the native Android/iOS Stack push settle before expanding off-screen FAQ rows
// and mounting the native search TextInput (top 6 FAQ rows + visual search box paint on Frame 0).
const HELP_FOCUS_TRANSITION_DELAY_MS = 260;
const HELP_INITIAL_VISIBLE_FAQ_COUNT = 6;

// Maps each FAQ topic chip to its matching vector icon name.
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
  const routeParams = useLocalSearchParams<{ from?: string }>();
  const showIosSettingsBack = (Platform.OS === 'ios' || Platform.OS === 'android') && routeParams.from === 'settings';
  const screenThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 800);
  const isDark = screenThemeMode === 'dark';
  const T = isDark ? GDark : GLight;
  const { t } = useTranslation();
  const hideActionSheet = useUIState((s) => s.hideActionSheet);

  // Build theme-aware styles once per dark/light mode change.
  const styles = useMemo(() => makeHelpStyles(T, isDark), [T, isDark]);

  // Track active topic filter, top-right filter dropdown state, search text/focus, and expanded accordion items.
  const [selectedCategory, setSelectedCategory] = useState<HelpFaqCategory>('All');
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [faqQuery, setFaqQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchPromoted, setSearchPromoted] = useState(false);
  const searchInputRef = useRef<TextInput>(null);
  const pendingSearchFocusRef = useRef(false);
  const [expandedFaqIds, setExpandedFaqIds] = useState<string[]>(['connect-account']);
  const [allFaqsReady, setAllFaqsReady] = useState(Platform.OS !== 'android');
  useEffect(() => {
    if (allFaqsReady) return undefined;
    const frameId = requestAnimationFrame(() => setAllFaqsReady(true));
    return () => cancelAnimationFrame(frameId);
  }, [allFaqsReady]);
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused, HELP_BODY_PREWARM_DELAY_MS,
  );

  // If the user taps Search mid-slide, immediately promote to the live TextInput and focus it.
  const handlePromoteSearchAndFocus = useCallback(() => {
    pendingSearchFocusRef.current = true;
    setSearchPromoted(true);
  }, []);

  useEffect(() => {
    if (!pendingSearchFocusRef.current) return undefined;
    if (!isScreenFocused && !searchPromoted) return undefined;
    pendingSearchFocusRef.current = false;
    const rafId = requestAnimationFrame(() => {
      if (AppState.currentState === 'active') {
        searchInputRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [isScreenFocused, searchPromoted]);

  // Precompute how many FAQ entries exist in each topic category (static list).
  const categoryCounts = useMemo(() => getHelpCategoryCounts(), []);

  // Recompute the matching FAQ rows whenever the user changes topic or types a query.
  const matchedFaqItems = useMemo(
    () => selectHelpFaqItems({ category: selectedCategory, query: faqQuery }),
    [faqQuery, selectedCategory],
  );

  // Fill the full visible viewport on Frame 0 (first 6 rows) while appending below-the-fold
  // items after the push transition settles, keeping the badge at the true total count.
  const visibleFaqItems = useMemo(() => {
    if (!(allFaqsReady && isScreenFocused) && selectedCategory === 'All' && !faqQuery.trim()) {
      return matchedFaqItems.slice(0, HELP_INITIAL_VISIBLE_FAQ_COUNT);
    }
    return matchedFaqItems;
  }, [allFaqsReady, faqQuery, isScreenFocused, matchedFaqItems, selectedCategory]);

  // The FAQ rows stay mounted in the hidden retained layer, so a Settings/sidebar
  // tap reveals the finished page instead of building the list after the tap.
  // Each visit still starts from the top of the page with the dropdown closed.
  const faqScrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (!isScreenFocused) {
      setCategoryMenuOpen(false);
      faqScrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [isScreenFocused]);

  // Dismiss the category filter dropdown on Android hardware Back before popping Help.
  useEffect(() => {
    if (!categoryMenuOpen || !isScreenFocused) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setCategoryMenuOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [categoryMenuOpen, isScreenFocused]);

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

  // Automatically expands the first visible FAQ row after a filter or search change.
  const updateVisibleSelection = useCallback((category: HelpFaqCategory, query: string) => {
    const firstId = selectHelpFaqItems({ category, query })[0]?.id;
    setExpandedFaqIds(firstId ? [firstId] : []);
  }, []);

  // Allows users to expand or collapse multiple FAQ items independently.
  const handleToggleFaq = useCallback((faqId: string) => {
    setExpandedFaqIds((current) =>
      current.includes(faqId)
        ? current.filter((id) => id !== faqId)
        : [...current, faqId],
    );
  }, []);

  /**
   * Filters the visible FAQ items based on the selected support category (e.g., Accounts, Trading, Security).
   */
  const handleSelectCategory = useCallback((category: HelpFaqCategory) => {
    setSelectedCategory(category);
    setCategoryMenuOpen(false);
    updateVisibleSelection(category, faqQuery);
  }, [faqQuery, updateVisibleSelection]);

  const handleToggleCategoryMenu = useCallback(() => {
    Keyboard.dismiss();
    setCategoryMenuOpen((open) => !open);
  }, []);

  const handleCloseCategoryMenu = useCallback(() => {
    setCategoryMenuOpen(false);
  }, []);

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
      {/* Top navigation bar with menu drawer trigger and title */}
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
          {showIosSettingsBack ? (
            <IosSettingsStackBackButton
              color={menuIconColor}
              latencyLabel="help.back"
              style={styles.menuButton}
            />
          ) : (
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
          )}
          <Text style={styles.headerTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t('Help')}</Text>
        </View>
        <FastPressable
          testID="help-category-filter-button"
          onPress={handleToggleCategoryMenu}
          activateOnPressIn={Platform.OS !== 'ios'}
          latencyLabel="help.filter.toggle"
          hitSlop={10}
          style={[
            styles.headerFilterButton,
            (categoryMenuOpen || selectedCategory !== 'All') && styles.headerFilterButtonActive,
          ]}
          accessibilityRole="button"
          accessibilityLabel={t('Filter FAQ category')}
          accessibilityState={{ expanded: categoryMenuOpen }}
        >
          <Ionicons
            name="options-outline"
            size={18}
            color={categoryMenuOpen || selectedCategory !== 'All' ? accentColor : menuIconColor}
          />
          {selectedCategory !== 'All' ? <View style={styles.headerFilterActiveDot} /> : null}
        </FastPressable>
      </View>

      {/* Main scrollable FAQ body (rendered once the retained route layer is ready) */}
      {routeBodyReady ? <ScrollView
        ref={faqScrollRef}
        removeClippedSubviews={false}
        keyboardShouldPersistTaps="always"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        canCancelContentTouches={Platform.OS === 'ios'}
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: Math.max(24, insets.bottom + 24),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Standalone FAQ search bar */}
        <View style={[styles.searchBox, searchFocused && styles.searchBoxFocused]}>
          <Ionicons
            name="search-outline"
            size={17}
            color={searchFocused ? accentColor : mutedIconColor}
          />
          {(Platform.OS === 'android' && !isScreenFocused && !searchPromoted) || (Platform.OS === 'ios' && !isScreenFocused && !searchPromoted) ? (
            <FastPressable
              onPress={handlePromoteSearchAndFocus}
              latencyLabel="help.search.focus"
              accessibilityRole="search"
              accessibilityLabel={t('Search FAQ')}
              style={{ flex: 1, justifyContent: 'center' }}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={[
                  styles.searchInput,
                  {
                    color: faqQuery ? undefined : (isDark ? 'rgba(235,235,245,0.44)' : '#98A2B3'),
                    textAlignVertical: 'center',
                  },
                ]}
              >
                {faqQuery || t('Search FAQ')}
              </Text>
            </FastPressable>
          ) : (
            <TextInput
              ref={searchInputRef}
              accessibilityLabel={t('Search FAQ')}
              value={faqQuery}
              onChangeText={handleChangeQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder={t('Search FAQ')}
              placeholderTextColor={isDark ? 'rgba(235,235,245,0.44)' : '#98A2B3'}
              style={styles.searchInput}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />
          )}
          {faqQuery ? (
            <FastPressable
              onPress={handleClearQuery}
              latencyLabel="help.search.clear"
              hitSlop={8}
              style={styles.searchClear}
              accessibilityRole="button"
              accessibilityLabel="Clear FAQ search"
            >
              <Ionicons name="close-circle" size={17} color={mutedIconColor} />
            </FastPressable>
          ) : null}
        </View>

        {/* Streamlined FAQ section bar and matching count badge */}
        <View style={styles.listHeader}>
          <Text
            style={styles.listSectionLabel}
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          >
            {normalizedQuery
              ? t('Search results')
              : selectedCategory === 'All'
                ? t('Frequently asked questions')
                : `${t(selectedCategory)} · ${t('FAQ')}`}
          </Text>
          <View style={styles.resultPill}>
            <Text style={styles.resultPillText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}>
              {matchedFaqItems.length}
            </Text>
          </View>
        </View>

        {/* Collapsible FAQ accordion rows or an empty-state panel when nothing matches */}
        <View style={styles.faqList}>
          {visibleFaqItems.length > 0 ? visibleFaqItems.map((item) => (
            <FaqRow
              key={item.id}
              item={item}
              expanded={expandedFaqIds.includes(item.id)}
              styles={styles}
              iconColor={accentColor}
              themeMode={screenThemeMode}
              onToggle={handleToggleFaq}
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

      {/* Top-right category filter dropdown menu (All, Account, Trading, Charts, Safety) */}
      {categoryMenuOpen && isScreenFocused ? (
        <View style={styles.dropdownOverlay} pointerEvents="box-none">
          <FastPressable
            style={StyleSheet.absoluteFillObject}
            onPress={handleCloseCategoryMenu}
            latencyLabel="help.filter.backdrop"
            accessibilityRole="button"
            accessibilityLabel={t('Close category filter')}
          />
          <View
            testID="help-category-dropdown"
            style={[
              styles.dropdownMenu,
              {
                top: Math.max(insets.top, 0) + 54,
                right: 18 + insets.right,
              },
            ]}
          >
            {HELP_CATEGORY_FILTERS.map((category) => {
              const selected = category === selectedCategory;

              return (
                <FastPressable
                  key={category}
                  style={({ pressed }) => [
                    styles.dropdownItem,
                    selected && styles.dropdownItemActive,
                    pressed && styles.dropdownItemPressed,
                  ]}
                  onPress={() => handleSelectCategory(category)}
                  latencyLabel={`help.filter.${category}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Ionicons
                    name={CATEGORY_ICONS[category]}
                    size={14}
                    color={selected ? accentColor : mutedIconColor}
                  />
                  <Text
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    numberOfLines={1}
                    style={[styles.dropdownItemText, selected && styles.dropdownItemTextActive]}
                  >
                    {t(category)}
                  </Text>
                  <View style={[styles.dropdownItemCountBadge, selected && styles.dropdownItemCountBadgeActive]}>
                    <Text
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
                      style={[styles.dropdownItemCountText, selected && styles.dropdownItemCountTextActive]}
                    >
                      {categoryCounts[category]}
                    </Text>
                  </View>
                </FastPressable>
              );
            })}
          </View>
        </View>
      ) : null}

    </Screen>
  );
});

// Route entry wrapper that lets the native Stack push settle before expanding off-screen
// FAQ rows and mounting the live search TextInput (top 6 rows paint on Frame 0).
export function HelpScreen() {
  const isScreenFocused = useIsFocused();
  const transitionReady = useDeferredActiveFlag(
    isScreenFocused,
    Platform.OS === 'ios' || Platform.OS === 'android' ? HELP_FOCUS_TRANSITION_DELAY_MS : 0,
  );
  const deferredScreenFocused = useNextFrameValue(transitionReady);
  return <HelpScreenInner isScreenFocused={deferredScreenFocused} />;
}

/**
 * A collapsible UI component representing a single Frequently Asked Question and its detailed answer.
 */
const FaqRow = memo(function FaqRow({
  item,
  expanded,
  styles,
  iconColor,
  themeMode,
  onToggle,
}: {
  item: HelpFaqItem;
  expanded: boolean;
  styles: HelpStyles;
  iconColor: string;
  themeMode: 'light' | 'dark';
  onToggle: (faqId: string) => void;
}) {
  const { t } = useTranslation();
  const tileTheme = resolveSettingsRowIconTheme(item.icon, themeMode, {
    bg: '#2563EB',
    border: themeMode === 'dark' ? 'rgba(147, 197, 253, 0.28)' : 'rgba(37, 99, 235, 0.22)',
    glyph: '#FFFFFF',
  });
  return (
    <FastPressable
      style={styles.faqRow}
      android_ripple={null}
      onPress={() => onToggle(item.id)}
      latencyLabel={`help.faq.${item.id}`}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
    >
      <View style={styles.faqQuestionRow}>
        <View
          style={[
            styles.faqIcon,
            { backgroundColor: tileTheme.bg, borderColor: tileTheme.border },
          ]}
        >
          <SettingsVectorIcon name={item.icon} size={18} color={tileTheme.glyph} />
        </View>
        <View style={styles.faqQuestionContent}>
          <Text style={styles.faqCategory} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t(item.category)}</Text>
          <Text style={styles.faqQuestion} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>{item.question}</Text>
        </View>
        <View style={[styles.faqChevronWrap, expanded && styles.faqChevronWrapExpanded]}>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={iconColor} />
        </View>
      </View>
      {expanded ? (
        <View style={styles.answerPanel}>
          <Text style={styles.answerText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>{item.answer}</Text>
        </View>
      ) : null}
    </FastPressable>
  );
});
