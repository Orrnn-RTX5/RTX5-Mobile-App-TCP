// =============================================================================
// FILE: AlertRow.tsx
//
// One row in the "MY ALERTS" list of the Price Alerts screen. It shows: an icon for the direction
// (up, down, or both ways), the symbol, a "Triggered" badge when the alert already fired, the
// condition with the target price, the optional note, the time the alert was created, and a trash
// button to delete it. Triggered alerts are shown in grey. A row being deleted has a faded,
// disabled trash button. Used only by the Price Alerts screen.
// =============================================================================

// The app's button, React, native pieces, icons, the alert type, time and price formatters, and
// the theme and style types.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import React from 'react';
import { Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { PriceAlert } from '../../../api/alerts';
import { formatBrokerTime } from '../../../utils/brokerTime';
import { formatBackendPrice } from '../../../utils/backendPrice';
import type { ThemeColors } from '../../../ui/theme/glass';
import type { PriceAlertsStyles } from './styles';

// The alert's time as broker time text, or "--" when it is missing or cannot be formatted.
function safeTime(ts: number): string {
  if (!ts) return '--';
  try { return formatBrokerTime(ts); } catch { return '--'; }
}

/**
 * The alert to show, what to do on delete, whether it is being deleted, whether it is the last row
 * (no line under it), and theme colors, dark mode and styles from the screen.
 */
export type AlertRowProps = {
  alert: PriceAlert;
  onDelete: () => void;
  isDeleting: boolean;
  isLast: boolean;
  T: ThemeColors;
  isDark: boolean;
  styles: PriceAlertsStyles;
};

/**
 * One alert row.
 */
export function AlertRow({
  alert,
  onDelete,
  isDeleting,
  isLast,
  T,
  isDark,
  styles,
}: AlertRowProps) {
  // Which way the alert watches the price.
  const isAbove = alert.condition === 'above';

  // `cross` fires when price crosses the level in either direction.
  const isCross = alert.condition === 'cross';

  // Condition text and color: buy color for Above, sell color for Below, normal text for Cross.
  const conditionLabel = isAbove ? '▲ Above' : isCross ? '↕ Cross' : '▼ Below';
  const conditionColor = isAbove
    ? T.trading.buy.primary
    : isCross
      ? T.text
      : T.trading.sell.primary;

  return (
    <>
      {/* The row: icon, details, trash button. */}
      <View style={styles.alertRow}>
        {/* Rounded icon box. Its soft background follows the direction; grey when triggered. */}
        {/* Direction icon */}
        <View style={[
          styles.alertIcon,
          { backgroundColor: alert.triggered
            ? (isDark ? T.glass1 : '#F1F5F9')
            : isAbove
              ? T.upGlow
              : isCross
                ? (isDark ? T.glass1 : '#F1F5F9')
                : (isDark ? T.downGlow : 'rgba(239,68,68,0.12)'),
          },
        ]}>
          {/* Arrow icon for the direction, grey when triggered. */}
          <Ionicons
            name={isAbove ? 'trending-up' : isCross ? 'swap-vertical' : 'trending-down'}
            size={18}
            color={alert.triggered ? T.textMuted : conditionColor}
          />
        </View>

        {/* The text part of the row. */}
        {/* Details */}
        <View style={styles.alertBody}>
          {/* Symbol (grey when triggered) and the "Triggered" badge. */}
          <View style={styles.alertTopRow}>
            <Text style={[styles.alertSymbol, { color: alert.triggered ? T.textMuted : T.text }]}>
              {alert.symbol}
            </Text>
            {alert.triggered && (
              <View style={styles.triggeredBadge}>
                <Text style={styles.triggeredBadgeText}>Triggered</Text>
              </View>
            )}
          </View>

          {/* Condition and target price, for example "▲ Above 1.08500". */}
          <Text style={[styles.alertCondition, {
            color: alert.triggered ? T.textMuted : conditionColor,
          }]}>
            {conditionLabel} {formatBackendPrice(alert.price)}
          </Text>

          {/* The user's note on one line, when there is one. */}
          {!!alert.message && (
            <Text style={[styles.alertMessage, { color: T.textMuted }]} numberOfLines={1}>
              {alert.message}
            </Text>
          )}

          {/* Creation time in small faint text. */}
          <Text style={[styles.alertTime, { color: isDark ? T.textDimmed : '#CBD5E1' }]}>
            {safeTime(alert.created_at)}
          </Text>
        </View>

        {/* Trash button. Disabled and faded while this alert is being deleted. */}
        {/* Delete */}
        <Pressable
          hitSlop={12}
          onPress={onDelete}
          disabled={isDeleting}
          style={[styles.deleteBtn, isDeleting && { opacity: 0.4 }]}
        >
          <Ionicons name="trash-outline" size={18} color={isDark ? T.textMuted : '#94A3B8'} />
        </Pressable>
      </View>

      {/* A thin line under every row except the last. */}
      {!isLast && <View style={styles.separator} />}
    </>
  );
}
