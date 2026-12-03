// =============================================================================
// FILE: AlertRow.tsx
//
// One row in the "MY ALERTS" list of the Price Alerts screen. Displays direction
// or scheduled-time icon, symbol, status badge (Active / Triggered / Disabled /
// Expired), source/action/iterations/expiration metadata chips, condition with
// target price or time, optional note, creation/trigger timestamp, enable/re-arm
// control, and delete button.
// =============================================================================

import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import React from 'react';
import { Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { PriceAlert } from '../../../api/alerts';
import { formatBrokerTime } from '../../../utils/brokerTime';
import { formatBackendPrice } from '../../../utils/backendPrice';
import type { ThemeColors } from '../../../ui/theme/glass';
import type { MergedPriceAlert } from './alertParityModel';
import type { PriceAlertsStyles } from './styles';

function safeTime(ts: number): string {
  if (!ts) return '--';
  try { return formatBrokerTime(ts); } catch { return '--'; }
}

export type AlertRowProps = {
  alert: PriceAlert | MergedPriceAlert;
  onDelete: () => void;
  onToggleEnabled?: () => void;
  onRearm?: () => void;
  isDeleting: boolean;
  isReadOnly?: boolean;
  isLast: boolean;
  T: ThemeColors;
  isDark: boolean;
  styles: PriceAlertsStyles;
};

const SOURCE_LABELS: Record<string, string> = {
  bid: 'Bid',
  ask: 'Ask',
  last: 'Last',
  time: 'Time',
};

const ACTION_LABELS: Record<string, string> = {
  sound: 'Sound',
  notification: 'Notification',
  alert: 'Alert',
};

const SOUND_LABELS: Record<string, string> = {
  alert: 'Alert',
  chime: 'Chime',
  ok: 'OK',
  timeout: 'Timeout',
};

export function AlertRow({
  alert,
  onDelete,
  onToggleEnabled,
  onRearm,
  isDeleting,
  isReadOnly = false,
  isLast,
  T,
  isDark,
  styles,
}: AlertRowProps) {
  const parityAlert = alert as Partial<MergedPriceAlert>;
  const source = parityAlert.source ?? 'bid';
  const action = parityAlert.action ?? 'notification';
  const sound = parityAlert.sound ?? 'alert';
  const isTimeAlert = source === 'time';
  const isDisabled = !alert.triggered && !parityAlert.expired && parityAlert.enabled === false;
  const isExpired = !alert.triggered && Boolean(parityAlert.expired);
  const isInactive = alert.triggered || isDisabled || isExpired;

  const isAbove = alert.condition === 'above';

  // `cross` fires when price crosses the level in either direction.
  const isCross = alert.condition === 'cross';

  const conditionLabel = isTimeAlert
    ? 'At'
    : (isAbove ? '▲ Above' : isCross ? '↕ Cross' : '▼ Below');
  const conditionColor = isTimeAlert
    ? T.accent
    : isAbove
      ? T.trading.buy.primary
      : isCross
        ? T.text
        : T.trading.sell.primary;

  const statusLabel = alert.triggered
    ? 'Triggered'
    : isExpired
      ? 'Expired'
      : isDisabled
        ? 'Disabled'
        : 'Active';

  const statusBg = alert.triggered
    ? (isDark ? T.glass1 : '#F1F5F9')
    : isExpired
      ? (isDark ? 'rgba(239,68,68,0.16)' : 'rgba(239,68,68,0.10)')
      : isDisabled
        ? (isDark ? T.glass1 : '#F1F5F9')
        : (isDark ? 'rgba(34,197,94,0.16)' : 'rgba(22,163,74,0.12)');

  const statusTextColor = alert.triggered
    ? (isDark ? T.textDimmed : '#94A3B8')
    : isExpired
      ? T.down
      : isDisabled
        ? T.textMuted
        : T.up;

  const actionSummary = action === 'sound'
    ? `${ACTION_LABELS[action]} (${SOUND_LABELS[sound] ?? 'Alert'})`
    : (ACTION_LABELS[action] ?? 'Notification');

  const iterationCount = parityAlert.iterationCount ?? (alert.triggered ? 1 : 0);
  const maxIterationsLabel = parityAlert.maxIterations === null
    ? '∞'
    : String(parityAlert.maxIterations ?? 1);

  const iconName = isTimeAlert
    ? 'time-outline'
    : isAbove
      ? 'trending-up'
      : isCross
        ? 'swap-vertical'
        : 'trending-down';

  const targetDisplay = isTimeAlert
    ? `${conditionLabel} ${safeTime(parityAlert.targetTimeMs ?? 0)}`
    : `${conditionLabel} ${formatBackendPrice(alert.price)}`;

  const showToggleOrRearm = Boolean(onToggleEnabled || onRearm) && !isExpired;

  return (
    <>
      <View style={styles.alertRow}>
        <View style={[
          styles.alertIcon,
          { backgroundColor: isInactive
            ? (isDark ? T.glass1 : '#F1F5F9')
            : isTimeAlert
              ? (isDark ? T.glass1 : 'rgba(37,99,235,0.10)')
              : isAbove
                ? T.upGlow
                : isCross
                  ? (isDark ? T.glass1 : '#F1F5F9')
                  : (isDark ? T.downGlow : 'rgba(239,68,68,0.12)'),
          },
        ]}>
          <Ionicons
            name={iconName}
            size={18}
            color={isInactive ? T.textMuted : conditionColor}
          />
        </View>

        <View style={styles.alertBody}>
          <View style={styles.alertTopRow}>
            <Text style={[styles.alertSymbol, { color: isInactive ? T.textMuted : T.text }]}>
              {alert.symbol || (isTimeAlert ? 'TIME' : '')}
            </Text>
            <View style={[styles.triggeredBadge, { backgroundColor: statusBg }]}>
              <Text style={[styles.triggeredBadgeText, { color: statusTextColor }]}>
                {statusLabel}
              </Text>
            </View>
          </View>

          <Text style={[styles.alertCondition, {
            color: isInactive ? T.textMuted : conditionColor,
          }]}>
            {targetDisplay}
          </Text>

          <View style={styles.alertMetaRow}>
            <View style={styles.alertMetaChip}>
              <Text style={[styles.alertMetaChipText, { color: T.textMuted }]}>
                {SOURCE_LABELS[source] ?? 'Bid'}
              </Text>
            </View>
            <View style={styles.alertMetaChip}>
              <Text style={[styles.alertMetaChipText, { color: T.textMuted }]}>
                {actionSummary}
              </Text>
            </View>
            <View style={styles.alertMetaChip}>
              <Text style={[styles.alertMetaChipText, { color: T.textMuted }]}>
                {iterationCount}/{maxIterationsLabel}
              </Text>
            </View>
            {parityAlert.expiresAt ? (
              <View style={styles.alertMetaChip}>
                <Text style={[styles.alertMetaChipText, { color: T.textMuted }]}>
                  Exp {safeTime(parityAlert.expiresAt)}
                </Text>
              </View>
            ) : null}
          </View>

          {!!alert.message && (
            <Text style={[styles.alertMessage, { color: T.textMuted }]} numberOfLines={1}>
              {alert.message}
            </Text>
          )}

          <Text style={[styles.alertTime, { color: isDark ? T.textDimmed : '#CBD5E1' }]}>
            {alert.triggered && parityAlert.triggeredAt
              ? `Triggered ${safeTime(parityAlert.triggeredAt)}`
              : safeTime(alert.created_at)}
          </Text>
        </View>

        <View style={styles.rowActions}>
          {showToggleOrRearm && (
            <Pressable
              hitSlop={10}
              onPress={alert.triggered ? (onRearm ?? onToggleEnabled) : onToggleEnabled}
              disabled={isDeleting || isReadOnly}
              accessibilityLabel={alert.triggered ? 'Re-arm alert' : (isDisabled ? 'Enable alert' : 'Disable alert')}
              style={[styles.actionIconBtn, (isDeleting || isReadOnly) && { opacity: 0.4 }]}
            >
              <Ionicons
                name={alert.triggered ? 'refresh-outline' : (isDisabled ? 'play-outline' : 'pause-outline')}
                size={18}
                color={isDark ? T.textMuted : '#64748B'}
              />
            </Pressable>
          )}
          <Pressable
            hitSlop={12}
            onPress={onDelete}
            disabled={isDeleting}
            accessibilityLabel="Delete alert"
            style={[styles.deleteBtn, isDeleting && { opacity: 0.4 }]}
          >
            <Ionicons name="trash-outline" size={18} color={isDark ? T.textMuted : '#94A3B8'} />
          </Pressable>
        </View>
      </View>

      {!isLast && <View style={styles.separator} />}
    </>
  );
}
