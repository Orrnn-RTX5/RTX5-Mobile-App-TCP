// =============================================================================
// FILE: src/ui/components/Calendar/AgendaList.tsx
//
// Virtualized Day Agenda list for calendar events with complete handling of
// loading, empty, error, and offline states (plus cached-data offline banner),
// VoiceOver/TalkBack labels, and zero-delay `FastPressable` event rows.
// =============================================================================

import React, { memo, useCallback } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FastPressable } from '../FastPressable';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../theme/typography';
import { formatEventClock } from '../../../utils/calendarDate';
import type { CalendarEvent } from '../../../hooks/useCalendar';
import type { AgendaListProps } from './types';

function AgendaListInner<TEvent extends CalendarEvent = CalendarEvent>({
  title,
  events,
  status,
  isLoading,
  isRefreshing = false,
  isOffline,
  error,
  timezone,
  locale,
  onEventPress,
  onRetry,
  onRefresh,
  renderEventItem,
  emptyTitle = 'No events scheduled',
  emptySubtitle = 'Select another date or pull down to refresh.',
  offlineBannerText = 'Offline — showing cached events',
  styles,
  iconColor,
  accentColor,
  testID = 'calendar-agenda',
}: AgendaListProps<TEvent>) {
  const keyExtractor = useCallback((item: TEvent) => `agenda-event-${item.id}`, []);

  const renderSeparator = useCallback(
    () => <View style={styles.agendaSeparator} />,
    [styles.agendaSeparator],
  );

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<TEvent>) => {
      if (renderEventItem) {
        return <View>{renderEventItem(item, index)}</View>;
      }

      const timeLabel =
        item.isAllDay === true || item.startTimestampMs === undefined
          ? 'All day'
          : formatEventClock(item.startTimestampMs, timezone, locale, false).slice(0, 5);

      const accentBarColor = item.color ?? accentColor;
      const rowA11yLabel = [
        item.title,
        timeLabel,
        item.badge ?? '',
        item.subtitle ?? '',
      ]
        .filter(Boolean)
        .join(', ');

      return (
        <FastPressable
          accessibilityRole={onEventPress ? 'button' : 'text'}
          accessibilityLabel={rowA11yLabel}
          disabled={!onEventPress}
          onPress={onEventPress ? () => onEventPress(item) : undefined}
          style={({ pressed }) => [
            styles.agendaEventRow,
            pressed && Boolean(onEventPress) && styles.agendaEventRowPressed,
          ]}
          testID={`${testID}-item-${item.id}`}
        >
          <View
            pointerEvents="none"
            style={[styles.agendaEventAccentBar, { backgroundColor: accentBarColor }]}
          />

          <View style={styles.agendaEventTimeCol}>
            <Text
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
              numberOfLines={1}
              style={
                item.isAllDay === true || item.startTimestampMs === undefined
                  ? styles.agendaEventAllDayText
                  : styles.agendaEventTimeText
              }
            >
              {timeLabel}
            </Text>
          </View>

          <View style={styles.agendaEventBody}>
            <Text
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
              numberOfLines={2}
              style={styles.agendaEventTitle}
            >
              {item.title}
            </Text>
            {item.subtitle ? (
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
                numberOfLines={2}
                style={styles.agendaEventSubtitle}
              >
                {item.subtitle}
              </Text>
            ) : null}
          </View>

          {item.badge ? (
            <View style={styles.agendaEventBadge}>
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                numberOfLines={1}
                style={styles.agendaEventBadgeText}
              >
                {item.badge}
              </Text>
            </View>
          ) : null}
        </FastPressable>
      );
    },
    [
      accentColor,
      locale,
      onEventPress,
      renderEventItem,
      styles,
      testID,
      timezone,
    ],
  );

  const countLabel =
    events.length === 1 ? '1 event' : `${events.length} events`;

  const renderEmptyState = () => {
    if (status === 'loading' || (isLoading && events.length === 0)) {
      return (
        <View style={styles.agendaStateCard} testID={`${testID}-loading`}>
          <ActivityIndicator size="small" color={accentColor} />
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
            style={styles.agendaStateSubtitle}
          >
            Loading events...
          </Text>
        </View>
      );
    }

    if (status === 'offline') {
      return (
        <View style={styles.agendaStateCard} testID={`${testID}-offline`}>
          <View style={styles.agendaStateIconWrap}>
            <Ionicons name="cloud-offline-outline" size={22} color={accentColor} />
          </View>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
            style={styles.agendaStateTitle}
          >
            You are offline
          </Text>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
            style={styles.agendaStateSubtitle}
          >
            Reconnect to load events for this month.
          </Text>
          {onRetry ? (
            <FastPressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading events"
              onPress={onRetry}
              style={styles.agendaRetryButton}
              testID={`${testID}-retry-button`}
            >
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                style={styles.agendaRetryButtonText}
              >
                Retry
              </Text>
            </FastPressable>
          ) : null}
        </View>
      );
    }

    if (status === 'error') {
      return (
        <View style={styles.agendaStateCard} testID={`${testID}-error`}>
          <View style={styles.agendaStateIconWrap}>
            <Ionicons name="alert-circle-outline" size={22} color={accentColor} />
          </View>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
            style={styles.agendaStateTitle}
          >
            Could not load events
          </Text>
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
            style={styles.agendaStateSubtitle}
          >
            {error ?? 'Please try again in a moment.'}
          </Text>
          {onRetry ? (
            <FastPressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading events"
              onPress={onRetry}
              style={styles.agendaRetryButton}
              testID={`${testID}-retry-button`}
            >
              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                style={styles.agendaRetryButtonText}
              >
                Try Again
              </Text>
            </FastPressable>
          ) : null}
        </View>
      );
    }

    return (
      <View style={styles.agendaStateCard} testID={`${testID}-empty`}>
        <View style={styles.agendaStateIconWrap}>
          <Ionicons name="calendar-outline" size={22} color={iconColor} />
        </View>
        <Text
          allowFontScaling
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
          style={styles.agendaStateTitle}
        >
          {emptyTitle}
        </Text>
        <Text
          allowFontScaling
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
          style={styles.agendaStateSubtitle}
        >
          {emptySubtitle}
        </Text>
      </View>
    );
  };

  return (
    <View style={styles.agendaContainer} testID={testID}>
      <View style={styles.agendaHeaderRow}>
        <Text
          accessibilityRole="header"
          allowFontScaling
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
          numberOfLines={1}
          style={styles.agendaHeaderTitle}
          testID={`${testID}-title`}
        >
          {title}
        </Text>
        <Text
          allowFontScaling
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
          numberOfLines={1}
          style={styles.agendaHeaderCount}
          testID={`${testID}-count`}
        >
          {countLabel}
        </Text>
      </View>

      {isOffline && events.length > 0 ? (
        <View
          accessibilityRole="alert"
          style={styles.agendaOfflineBanner}
          testID={`${testID}-offline-banner`}
        >
          <Ionicons name="cloud-offline-outline" size={16} color={accentColor} />
          <Text
            allowFontScaling
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            numberOfLines={2}
            style={styles.agendaOfflineBannerText}
          >
            {offlineBannerText}
          </Text>
        </View>
      ) : null}

      <FlatList
        data={events}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        ItemSeparatorComponent={renderSeparator}
        ListEmptyComponent={renderEmptyState}
        contentContainerStyle={styles.agendaListContent}
        keyboardShouldPersistTaps="always"
        removeClippedSubviews={false}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={5}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              tintColor={accentColor}
              colors={[accentColor]}
            />
          ) : undefined
        }
      />
    </View>
  );
}

export const AgendaList = memo(AgendaListInner) as typeof AgendaListInner;
