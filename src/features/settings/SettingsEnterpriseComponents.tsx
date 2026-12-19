// =============================================================================
// FILE: src/features/settings/SettingsEnterpriseComponents.tsx
//
// WHAT THIS FILE DOES (in simple words):
// A toolkit of shared UI building blocks used across Settings information
// screens (such as User Guide, Help, and Journal/Support views) so they share
// one consistent look and feel.
//
// KEY PARTS:
// - SettingsEnterpriseHeader: Gradient top header card with icon, title,
//   status badge, optional search input, and a row of summary metrics.
// - EnterpriseFilterRail / EnterpriseTagRail: Horizontal pill filters and tags.
// - EnterpriseCoverageStrip / EnterpriseSectionHeader / EnterpriseGuardrailList:
//   Structured cards for summary counters, section headings, and info checklists.
// - EnterpriseEmptyState / EnterpriseTrustFooter / tintFor / borderFor:
//   Empty-list card, bottom trust notice, and hex-to-RGBA tint helpers.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import type { ThemeColors } from '../../ui/theme/glass';
import { useResponsiveLayout } from '../../ui/layout/useResponsiveLayout';
import {
  getHeaderGradient,
  type SettingsEnterpriseScreenStyles,
} from './SettingsEnterpriseScreen.styles';

// Shared prop types for metrics, status badges, guardrail rows, and optional header search.
export type SettingsIconName = keyof typeof Ionicons.glyphMap;

export type SettingsMetric = {
  label: string;
  value: number | string;
  accent?: string;
};

export type SettingsStatus = {
  label: string;
  color: string;
  icon?: SettingsIconName;
};

export type SettingsGuardrail = {
  label: string;
  value: string;
  icon: SettingsIconName;
};

type SearchConfig = {
  value: string;
  placeholder: string;
  onChangeText: (value: string) => void;
};

// Top command-style header card with responsive compact/wide layout, optional search bar, and metric pills.
export function SettingsEnterpriseHeader({
  T,
  isDark,
  styles,
  title,
  eyebrow,
  subtitle,
  icon,
  accent,
  status,
  search,
  metrics,
}: {
  T: ThemeColors;
  isDark: boolean;
  styles: SettingsEnterpriseScreenStyles;
  title: string;
  eyebrow: string;
  subtitle: string;
  icon: SettingsIconName;
  accent: string;
  status: SettingsStatus;
  search?: SearchConfig;
  metrics: SettingsMetric[];
}) {
  // Stack the icon and title vertically on narrow screens or large accessibility font scales.
  const layout = useResponsiveLayout();
  const compactHeader = layout.availableWidth / Math.max(1, layout.fontScale) < 600;
  const headerIcon = (
    <View style={[styles.headerIcon, { backgroundColor: tintFor(accent), borderColor: borderFor(accent) }]}>
      <Ionicons name={icon} size={21} color={accent} />
    </View>
  );

  const headerCopy = <>
    <View style={styles.eyebrowRow}>
      <View style={[styles.eyebrowBullet, { backgroundColor: accent }]} />
      <Text style={styles.eyebrow}>{eyebrow}</Text>
    </View>
    <Text style={styles.title}>{title}</Text>
    <Text style={styles.headerSubtitle}>{subtitle}</Text>
  </>;

  const statusBadge = (
    <View style={styles.statusBadge}>
      {status.icon ? <Ionicons name={status.icon} size={12} color={status.color} /> : <View style={[styles.statusDot, { backgroundColor: status.color }]} />}
      <Text style={styles.statusText}>{status.label}</Text>
    </View>
  );

  return (
    <View style={styles.commandHeader}>
      <LinearGradient
        colors={getHeaderGradient(isDark)}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.commandHeaderGradient}
      >
        {/* Top accent stripe and responsive title/status layout */}
        <View style={[styles.headerAccentBar, { backgroundColor: accent }]} />
        {compactHeader ? <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            {headerIcon}{statusBadge}
          </View>
          <View style={[styles.headerCenter, { flex: 0, width: '100%' }]}>{headerCopy}</View>
        </View> : <View style={styles.centeredHeaderRow}>
          <View style={styles.headerSide}>{headerIcon}</View>
          <View style={styles.headerCenter}>{headerCopy}</View>
          <View style={styles.headerSideRight}>{statusBadge}</View>
        </View>}

        {/* Optional keyword filter bar with inline clear button */}
        {search ? (
          <View style={styles.searchBox}>
            <Ionicons name="search" size={17} color={T.textMuted} />
            <TextInput
              value={search.value}
              onChangeText={search.onChangeText}
              placeholder={search.placeholder}
              placeholderTextColor={T.textMuted}
              style={styles.searchInput}
              selectionColor={accent}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {search.value.length > 0 && (
              <Pressable onPress={() => search.onChangeText('')} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={T.textMuted} />
              </Pressable>
            )}
          </View>
        ) : null}

        {/* Summary metric pills across the bottom of the header card */}
        <View style={styles.telemetryRow}>
          {metrics.map((metric) => (
            <EnterpriseMetric key={metric.label} metric={metric} styles={styles} />
          ))}
        </View>
      </LinearGradient>
    </View>
  );
}

// Single numeric or text KPI pill displayed inside the header telemetry strip.
export function EnterpriseMetric({
  metric,
  styles,
}: {
  metric: SettingsMetric;
  styles: SettingsEnterpriseScreenStyles;
}) {
  return (
    <View style={styles.metric}>
      <Text style={[styles.metricValue, metric.accent ? { color: metric.accent } : null]}>
        {metric.value}
      </Text>
      <Text style={styles.metricLabel}>{metric.label}</Text>
    </View>
  );
}

// Horizontally scrollable pill bar letting users pick one active filter category.
export function EnterpriseFilterRail<TFilter extends string>({
  filters,
  selectedFilter,
  onSelect,
  styles,
}: {
  filters: readonly TFilter[];
  selectedFilter: TFilter;
  onSelect: (filter: TFilter) => void;
  styles: SettingsEnterpriseScreenStyles;
}) {
  return (
    <ScrollView
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.filterRail}
    >
      {filters.map((filter) => {
        const selected = filter === selectedFilter;

        return (
          <Pressable
            key={filter}
            style={[styles.filterPill, selected && styles.filterPillActive]}
            onPress={() => onSelect(filter)}
          >
            <Text style={[styles.filterPillText, selected && styles.filterPillTextActive]} numberOfLines={1}>
              {filter}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// Two-part horizontal summary banner pairing a highlighted count on the left with explanatory copy on the right.
export function EnterpriseCoverageStrip({
  value,
  label,
  title,
  text,
  styles,
}: {
  value: string | number;
  label: string;
  title: string;
  text: string;
  styles: SettingsEnterpriseScreenStyles;
}) {
  return (
    <View style={styles.coverageStrip}>
      <View style={styles.coverageBlock}>
        <Text style={styles.coverageValue} numberOfLines={1}>{value}</Text>
        <Text style={styles.coverageLabel}>{label}</Text>
      </View>
      <View style={styles.coverageDivider} />
      <View style={styles.coverageBlockWide}>
        <Text style={styles.coverageTitle}>{title}</Text>
        <Text style={styles.coverageText}>{text}</Text>
      </View>
    </View>
  );
}

// Section heading row pairing a title and subtitle on the left with an item count on the right.
export function EnterpriseSectionHeader({
  title,
  subtitle,
  count,
  styles,
}: {
  title: string;
  subtitle: string;
  count: number | string;
  styles: SettingsEnterpriseScreenStyles;
}) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionHeaderCopy}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <Text style={styles.sectionSubtitle}>{subtitle}</Text>
      </View>
      <Text style={styles.sectionCount} numberOfLines={1}>{count}</Text>
    </View>
  );
}

// Compact rounded label pill used inside card metadata tag lists.
export function EnterpriseTag({
  label,
  styles,
}: {
  label: string;
  styles: SettingsEnterpriseScreenStyles;
}) {
  return (
    <View style={styles.tagChip}>
      <Text style={styles.tagText} numberOfLines={1}>{label}</Text>
    </View>
  );
}

// Wrapping horizontal list of tags, optionally capped to a maximum count.
export function EnterpriseTagRail({
  labels,
  styles,
  limit,
}: {
  labels: readonly string[];
  styles: SettingsEnterpriseScreenStyles;
  limit?: number;
}) {
  const visibleLabels = typeof limit === 'number' ? labels.slice(0, limit) : labels;

  if (visibleLabels.length === 0) return null;

  return (
    <View style={styles.tagRail}>
      {visibleLabels.map((label) => (
        <EnterpriseTag key={label} label={label} styles={styles} />
      ))}
    </View>
  );
}

// Vertical list of icon-prefixed key/value rows highlighting safety rules or capability notes.
export function EnterpriseGuardrailList({
  items,
  T,
  styles,
  accent,
}: {
  items: readonly SettingsGuardrail[];
  T: ThemeColors;
  styles: SettingsEnterpriseScreenStyles;
  accent?: string;
}) {
  return (
    <View style={styles.guardrailList}>
      {items.map((item) => (
        <View key={item.label} style={styles.guardrailRow}>
          <View style={[styles.guardrailIcon, accent ? { backgroundColor: tintFor(accent), borderColor: borderFor(accent) } : null]}>
            <Ionicons name={item.icon} size={17} color={accent ?? T.accent} />
          </View>
          <View style={styles.guardrailBody}>
            <Text style={styles.guardrailTitle} numberOfLines={1}>{item.label}</Text>
            <Text style={styles.guardrailText}>{item.value}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

// Centered empty-list card displayed when a filter or search returns zero items.
export function EnterpriseEmptyState({
  T,
  styles,
  title,
  subtitle,
}: {
  T: ThemeColors;
  styles: SettingsEnterpriseScreenStyles;
  title: string;
  subtitle: string;
}) {
  return (
    <View style={styles.emptyCard}>
      <View style={styles.emptyIconWrap}>
        <Ionicons name="file-tray-outline" size={22} color={T.textMuted} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptySubtitle}>{subtitle}</Text>
    </View>
  );
}

// Reassuring footer banner placed at the bottom of Settings info screens (e.g., data privacy or read-only notice).
export function EnterpriseTrustFooter({
  T,
  styles,
  icon,
  title,
  text,
  color,
}: {
  T: ThemeColors;
  styles: SettingsEnterpriseScreenStyles;
  icon: SettingsIconName;
  title: string;
  text: string;
  color?: string;
}) {
  const iconColor = color ?? T.up;

  return (
    <View style={styles.trustFooter}>
      <View style={[styles.trustIcon, { backgroundColor: tintFor(iconColor) }]}>
        <Ionicons name={icon} size={15} color={iconColor} />
      </View>
      <View style={styles.trustBody}>
        <Text style={styles.trustTitle} numberOfLines={1}>{title}</Text>
        <Text style={styles.trustText}>{text}</Text>
      </View>
    </View>
  );
}

// Small dot divider placed between inline metadata fragments.
export function EnterpriseMetaSeparator({
  styles,
}: {
  styles: SettingsEnterpriseScreenStyles;
}) {
  return <View style={styles.metaSeparator} />;
}

// Converts a 6-digit hex color (e.g. #2563EB) into a soft translucent fill color (14% alpha).
export function tintFor(color: string): string {
  if (/^#[0-9A-Fa-f]{6}$/.test(color)) {
    const r = Number.parseInt(color.slice(1, 3), 16);
    const g = Number.parseInt(color.slice(3, 5), 16);
    const b = Number.parseInt(color.slice(5, 7), 16);

    return `rgba(${r},${g},${b},0.14)`;
  }

  return 'rgba(59,130,246,0.14)';
}

// Converts a 6-digit hex color into a matching subtle border color (28% alpha).
export function borderFor(color: string): string {
  if (/^#[0-9A-Fa-f]{6}$/.test(color)) {
    const r = Number.parseInt(color.slice(1, 3), 16);
    const g = Number.parseInt(color.slice(3, 5), 16);
    const b = Number.parseInt(color.slice(5, 7), 16);

    return `rgba(${r},${g},${b},0.28)`;
  }

  return 'rgba(59,130,246,0.28)';
}

// Flex row wrapper for short inline badges or timestamps at the top of an enterprise card.
export function LeadMeta({
  children,
  styles,
}: {
  children: ReactNode;
  styles: SettingsEnterpriseScreenStyles;
}) {
  return <View style={styles.leadMetaRow}>{children}</View>;
}
