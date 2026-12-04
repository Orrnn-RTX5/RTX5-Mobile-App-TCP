import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { type NewsPalette } from '../newsTheme';
import {
  CATEGORY_FILTERS,
  NEWS_VIEW_TABS,
  type CategoryFilter,
  type NewsViewFilter,
  type ScopeFilter,
} from '../types';

export interface NewsToolbarProps {
  palette: NewsPalette;
  isTablet: boolean;
  isNarrowPhone: boolean;
  viewFilter: NewsViewFilter;
  scope: ScopeFilter;
  category: CategoryFilter;
  selectedSymbol: string | null;
  visibleCount: number;
  unreadCount: number;
  importantCount: number;
  loading: boolean;
  bannerMessage: string | null;
  onSelectViewTab: (tab: NewsViewFilter) => void;
  onSelectScope: (scope: ScopeFilter) => void;
  onSelectCategory: (category: CategoryFilter) => void;
  onRefresh: () => void;
}

type ActivePicker = 'scope' | 'category' | null;

const CATEGORY_ICONS: Record<CategoryFilter, keyof typeof Ionicons.glyphMap> = {
  all: 'sparkles-outline',
  forex: 'swap-horizontal-outline',
  gold: 'diamond-outline',
  oil: 'flame-outline',
  market: 'trending-up-outline',
};

export const NewsToolbar: React.FC<NewsToolbarProps> = memo(function NewsToolbar({
  palette,
  isTablet,
  isNarrowPhone,
  viewFilter,
  scope,
  category,
  selectedSymbol,
  visibleCount,
  unreadCount,
  importantCount,
  loading,
  bannerMessage,
  onSelectViewTab,
  onSelectScope,
  onSelectCategory,
  onRefresh,
}) {
  const [activePicker, setActivePicker] = useState<ActivePicker>(null);
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!loading) {
      spinAnim.stopAnimation();
      spinAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 850,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [loading, spinAnim]);

  const spinInterpolation = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const activeCategoryLabel =
    CATEGORY_FILTERS.find((opt) => opt.value === category)?.label ?? 'All';
  const scopePillLabel =
    scope === 'symbol' ? selectedSymbol || 'Symbol' : 'All Markets';

  // Google News–style Material 3 underline view tabs (All | Unread | Important)
  const renderUnderlineTabs = () => (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="News filters"
      style={[
        styles.underlineTabRow,
        !isTablet && { borderBottomColor: palette.borderDivider },
        isTablet && styles.underlineTabRowTablet,
      ]}
    >
      {NEWS_VIEW_TABS.map((tab) => {
        const selected = viewFilter === tab.id;
        const badgeValue =
          tab.id === 'unread'
            ? unreadCount
            : tab.id === 'important'
              ? importantCount
              : null;

        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={tab.label}
            latencyLabel={`news.tab.${tab.id}`}
            onPress={() => onSelectViewTab(tab.id)}
            style={[styles.underlineTabBtn, isTablet && styles.underlineTabBtnTablet]}
          >
            <View style={styles.underlineTabInner}>
              {tab.id === 'important' ? (
                <Ionicons
                  name={selected ? 'star' : 'star-outline'}
                  size={13}
                  color={selected ? palette.accentBrand : palette.textSecondary}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={[
                  styles.underlineTabText,
                  {
                    color: selected ? palette.accentBrand : palette.textSecondary,
                    fontWeight: selected ? '700' : '500',
                  },
                ]}
              >
                {tab.label}
              </Text>
              {badgeValue !== null && badgeValue > 0 ? (
                <Text
                  style={[
                    styles.underlineTabCount,
                    {
                      color: selected ? palette.accentBrand : palette.textMuted,
                    },
                  ]}
                >
                  {badgeValue}
                </Text>
              ) : null}
            </View>
            {selected ? (
              <View
                accessible={false}
                style={[
                  styles.activeUnderlineIndicator,
                  { backgroundColor: palette.accentBrand },
                ]}
              />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );

  // Google News Material 3 tonal topic chips (clean borderless filled pills)
  const renderPhoneTopicStrip = () => (
    <ScrollView
      horizontal
      style={styles.topicScroll}
      contentContainerStyle={styles.topicScrollContent}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`News scope: ${scopePillLabel}`}
        latencyLabel="news.filter.scope"
        onPress={() => setActivePicker('scope')}
        style={[
          styles.topicChip,
          {
            backgroundColor:
              scope === 'symbol' ? palette.surfaceChipActive : palette.surfaceChipIdle,
          },
        ]}
      >
        <Ionicons
          name={scope === 'symbol' ? 'locate-outline' : 'globe-outline'}
          size={13.5}
          color={scope === 'symbol' ? palette.accentBrand : palette.textSecondary}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.topicChipText,
            {
              color: scope === 'symbol' ? palette.accentBrand : palette.textHeadline,
              fontWeight: scope === 'symbol' ? '700' : '500',
            },
          ]}
        >
          {scopePillLabel}
        </Text>
        <Ionicons
          name="chevron-down"
          size={12.5}
          color={scope === 'symbol' ? palette.accentBrand : palette.textMuted}
        />
      </Pressable>

      <View
        accessible={false}
        style={[styles.topicDivider, { backgroundColor: palette.borderDivider }]}
      />

      {CATEGORY_FILTERS.map((opt) => {
        const selected = category === opt.value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`News category: ${opt.label}`}
            latencyLabel={`news.category.${opt.value}`}
            onPress={() => onSelectCategory(opt.value)}
            style={[
              styles.topicChip,
              {
                backgroundColor: selected
                  ? palette.surfaceChipActive
                  : palette.surfaceChipIdle,
              },
            ]}
          >
            {selected ? (
              <Ionicons name="checkmark" size={13} color={palette.accentBrand} />
            ) : null}
            <Text
              numberOfLines={1}
              style={[
                styles.topicChipText,
                {
                  color: selected ? palette.accentBrand : palette.textSecondary,
                  fontWeight: selected ? '700' : '500',
                },
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );

  const renderTabletControls = () => (
    <View style={styles.tabletControlsRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`News scope: ${scopePillLabel}`}
        latencyLabel="news.filter.scope"
        onPress={() => setActivePicker('scope')}
        style={[
          styles.tabletSelectPill,
          {
            backgroundColor:
              scope === 'symbol' ? palette.surfaceChipActive : palette.surfaceChipIdle,
          },
        ]}
      >
        <Ionicons
          name={scope === 'symbol' ? 'locate-outline' : 'globe-outline'}
          size={13}
          color={scope === 'symbol' ? palette.accentBrand : palette.textSecondary}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.tabletSelectPillText,
            { color: scope === 'symbol' ? palette.accentBrand : palette.textHeadline },
          ]}
        >
          {scopePillLabel}
        </Text>
        <Ionicons name="chevron-down" size={12} color={palette.textMuted} />
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`News category: ${activeCategoryLabel}`}
        latencyLabel="news.filter.category"
        onPress={() => setActivePicker('category')}
        style={[
          styles.tabletSelectPill,
          {
            backgroundColor:
              category !== 'all' ? palette.surfaceChipActive : palette.surfaceChipIdle,
          },
        ]}
      >
        <Ionicons
          name={CATEGORY_ICONS[category]}
          size={13}
          color={category !== 'all' ? palette.accentBrand : palette.textSecondary}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.tabletSelectPillText,
            { color: category !== 'all' ? palette.accentBrand : palette.textHeadline },
          ]}
        >
          {activeCategoryLabel}
        </Text>
        <Ionicons name="chevron-down" size={12} color={palette.textMuted} />
      </Pressable>

      {!isNarrowPhone ? (
        <Text
          numberOfLines={1}
          style={[styles.recordCount, { color: palette.textMuted }]}
        >
          {visibleCount} stories
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Refresh"
        accessibilityState={{ disabled: loading }}
        disabled={loading}
        latencyLabel="news.toolbar.refresh"
        onPress={onRefresh}
        style={[
          styles.tabletRefreshBtn,
          {
            backgroundColor: palette.surfaceChipIdle,
            opacity: loading ? 0.55 : 1,
          },
        ]}
      >
        <Animated.View style={{ transform: [{ rotate: spinInterpolation }] }}>
          <Ionicons name="refresh" size={13.5} color={palette.textHeadline} />
        </Animated.View>
        <Text style={[styles.tabletRefreshText, { color: palette.textHeadline }]}>
          {loading ? 'Syncing…' : 'Refresh'}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <>
      <View
        style={[
          styles.toolbarRoot,
          {
            backgroundColor: palette.surfaceHeader,
            borderBottomColor: palette.borderDivider,
          },
        ]}
      >
        {isTablet ? (
          <View style={styles.tabletBar}>
            {renderUnderlineTabs()}
            {renderTabletControls()}
          </View>
        ) : (
          <View>
            {renderUnderlineTabs()}
            {renderPhoneTopicStrip()}
          </View>
        )}

        {/* Non-blocking stale-while-error warning banner */}
        {bannerMessage ? (
          <Pressable
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            accessibilityLabel={`${bannerMessage}. Tap to retry.`}
            latencyLabel="news.banner.retry"
            onPress={onRefresh}
            style={[
              styles.warningBanner,
              {
                backgroundColor: palette.warningBannerBg,
                borderTopColor: palette.importantBorder,
              },
            ]}
          >
            <Ionicons name="warning-outline" size={14} color={palette.warningBanner} />
            <Text
              numberOfLines={2}
              style={[styles.warningBannerText, { color: palette.warningBanner }]}
            >
              {bannerMessage}
            </Text>
            <Text style={[styles.warningRetryText, { color: palette.warningBanner }]}>
              Retry
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Material 3 Scope / Category Bottom Sheet Picker */}
      {activePicker !== null ? (
        <Modal
          {...OVERLAY_MODAL_PROPS}
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setActivePicker(null)}
        >
          <View style={styles.modalRoot}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close filter picker"
              style={styles.modalBackdrop}
              onPress={() => setActivePicker(null)}
            />
            <View
              style={[
                styles.pickerCard,
                {
                  backgroundColor: palette.surfaceReader,
                  borderColor: palette.borderCard,
                },
              ]}
            >
              <View style={styles.pickerHandleWrap}>
                <View
                  style={[
                    styles.pickerHandle,
                    { backgroundColor: palette.borderCard },
                  ]}
                />
              </View>

              <View style={[styles.pickerHeader, { borderBottomColor: palette.borderDivider }]}>
                <Text style={[styles.pickerTitle, { color: palette.textHeadline }]}>
                  {activePicker === 'scope' ? 'Edition & Scope' : 'Market Topic'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={() => setActivePicker(null)}
                  hitSlop={10}
                  style={styles.pickerCloseBtn}
                >
                  <Ionicons name="close" size={20} color={palette.textSecondary} />
                </Pressable>
              </View>

              <ScrollView
                style={styles.pickerList}
                contentContainerStyle={styles.pickerListContent}
                keyboardShouldPersistTaps="always"
                canCancelContentTouches={Platform.OS === 'ios'}
              >
                {activePicker === 'scope'
                  ? (
                      [
                        {
                          value: 'all' as const,
                          icon: 'globe-outline' as const,
                          label: 'All Markets',
                          subtitle: 'Global forex, metals, energy & macro stories',
                        },
                        {
                          value: 'symbol' as const,
                          icon: 'locate-outline' as const,
                          label: selectedSymbol
                            ? `Active Chart (${selectedSymbol})`
                            : 'Current Symbol',
                          subtitle: selectedSymbol
                            ? `Focus headlines on ${selectedSymbol} currencies`
                            : 'Filter stories to your active chart symbol',
                        },
                      ] as const
                    ).map((opt) => {
                      const selected = scope === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          latencyLabel={`news.scope.${opt.value}`}
                          onPress={() => {
                            onSelectScope(opt.value);
                            setActivePicker(null);
                          }}
                          style={[
                            styles.pickerRow,
                            {
                              backgroundColor: selected
                                ? palette.surfaceChipActive
                                : 'transparent',
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.pickerRowIconBox,
                              {
                                backgroundColor: selected
                                  ? palette.accentBrand
                                  : palette.surfaceChipIdle,
                              },
                            ]}
                          >
                            <Ionicons
                              name={opt.icon}
                              size={16}
                              color={selected ? (palette.isDark ? '#131314' : '#ffffff') : palette.textSecondary}
                            />
                          </View>
                          <View style={styles.pickerRowTextCol}>
                            <Text
                              style={[
                                styles.pickerRowTitle,
                                {
                                  color: selected
                                    ? palette.accentBrand
                                    : palette.textHeadline,
                                  fontWeight: selected ? '700' : '500',
                                },
                              ]}
                            >
                              {opt.label}
                            </Text>
                            <Text style={[styles.pickerRowSub, { color: palette.textSecondary }]}>
                              {opt.subtitle}
                            </Text>
                          </View>
                          {selected ? (
                            <Ionicons
                              name="checkmark"
                              size={20}
                              color={palette.accentBrand}
                            />
                          ) : null}
                        </Pressable>
                      );
                    })
                  : CATEGORY_FILTERS.map((opt) => {
                      const selected = category === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          latencyLabel={`news.category.${opt.value}`}
                          onPress={() => {
                            onSelectCategory(opt.value);
                            setActivePicker(null);
                          }}
                          style={[
                            styles.pickerRow,
                            {
                              backgroundColor: selected
                                ? palette.surfaceChipActive
                                : 'transparent',
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.pickerRowIconBox,
                              {
                                backgroundColor: selected
                                  ? palette.accentBrand
                                  : palette.surfaceChipIdle,
                              },
                            ]}
                          >
                            <Ionicons
                              name={CATEGORY_ICONS[opt.value]}
                              size={16}
                              color={selected ? (palette.isDark ? '#131314' : '#ffffff') : palette.textSecondary}
                            />
                          </View>
                          <View style={styles.pickerRowTextCol}>
                            <Text
                              style={[
                                styles.pickerRowTitle,
                                {
                                  color: selected
                                    ? palette.accentBrand
                                    : palette.textHeadline,
                                  fontWeight: selected ? '700' : '500',
                                },
                              ]}
                            >
                              {opt.label}
                            </Text>
                          </View>
                          {selected ? (
                            <Ionicons
                              name="checkmark"
                              size={20}
                              color={palette.accentBrand}
                            />
                          ) : null}
                        </Pressable>
                      );
                    })}
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  toolbarRoot: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabletBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 12,
  },
  underlineTabRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    height: 40,
  },
  underlineTabRowTablet: {
    paddingHorizontal: 0,
    borderBottomWidth: 0,
    height: 44,
    gap: 6,
  },
  underlineTabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  underlineTabBtnTablet: {
    flex: 0,
    paddingHorizontal: 14,
  },
  underlineTabInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  underlineTabText: {
    fontSize: 13.5,
    letterSpacing: 0.1,
  },
  underlineTabCount: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  activeUnderlineIndicator: {
    position: 'absolute',
    bottom: 0,
    height: 3,
    minWidth: 44,
    width: '54%',
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  topicScroll: {
    flexGrow: 0,
  },
  topicScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  topicChip: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 8,
    gap: 5,
  },
  topicChipText: {
    fontSize: 13,
    letterSpacing: 0.05,
  },
  topicDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 2,
  },
  tabletControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  tabletSelectPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 8,
    gap: 5,
    maxWidth: 164,
  },
  tabletSelectPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  recordCount: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 4,
  },
  tabletRefreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 8,
    gap: 5,
  },
  tabletRefreshText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  warningBannerText: {
    fontSize: 12.5,
    fontWeight: '500',
    flex: 1,
  },
  warningRetryText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.54)',
  },
  pickerCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    maxHeight: '62%',
    paddingBottom: 24,
  },
  pickerHandleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  pickerHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerTitle: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  pickerCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerList: {
    flexGrow: 0,
  },
  pickerListContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    gap: 4,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    gap: 12,
  },
  pickerRowIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pickerRowTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  pickerRowTitle: {
    fontSize: 14.5,
  },
  pickerRowSub: {
    fontSize: 12,
  },
});
