// ============================================================================
// FILE: src/market/BrokerFeedHealthBanner.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Defines the `BrokerFeedHealthBanner` React Native UI component that
//   subscribes to the live market-data feed health store (`feedHealthRuntime`),
//   checks that the health state belongs to the currently signed-in broker
//   session, and builds a presentation model (`buildFeedHealthBannerModel`).
//
// WHAT THIS DOES IN THE UI:
//   - Subscribes to `feedHealthRuntime` via `useSyncExternalStore` so the
//     component only re-renders when a meaningful feed-health status transition
//     occurs (never on every 40Hz price tick).
//   - If `model?.visible` is `false` (or there is no matching active broker
//     session), renders `null` so nothing takes up space on screen.
//   - When `model.visible` is `true`, renders an accessible alert banner card
//     (`accessibilityRole="alert"`):
//       * Critical tone (`model.tone === 'critical'`): red border (`#EF4444`),
//         soft red tint background (`rgba(239,68,68,0.10)`), and a
//         `cloud-offline-outline` icon.
//       * Warning tone (`model.tone === 'warning'`): amber border (`#F59E0B`),
//         soft amber tint background (`rgba(245,158,11,0.10)`), and a
//         `time-outline` icon.
//       * Three lines of text:
//         1. Title + Broker name (`{t(model.title)} · {model.brokerLabel}`)
//         2. Outage/delay explanation (`{t(model.reasonLabel)}`)
//         3. Last successful live update timestamp (`Last success: ...`)
//       * Optional `Retry` button (`FastPressable`) when `model.canRetry` is
//         `true`, which validates session ownership and triggers
//         `quotesWsService.connect()` on press-in.
// ============================================================================

// Vector icon set used to draw the offline cloud (`cloud-offline-outline`) or clock (`time-outline`) icon in the banner UI.
import Ionicons from '@expo/vector-icons/Ionicons';

// React hooks for memoizing the retry handler (`useCallback`), banner model (`useMemo`), and store subscription (`useSyncExternalStore`).
import React, { useCallback, useMemo, useSyncExternalStore } from 'react';

// Core React Native UI primitives and style types used to lay out and style the alert banner.
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

// Low-latency pressable button component used for the "Retry" action button in the banner UI.
import { FastPressable } from '../ui/components/FastPressable';

// Localization hook `t(...)` used to translate banner titles, reasons, and button labels in the UI.
import { useTranslation } from '../i18n/useTranslation';

// Theme hook providing the active dark/light text colors (`T.text`, `T.textSub`, `T.textMuted`).
import { useTheme } from '../ui/theme/useTheme';

// Live quotes WebSocket service invoked when the user taps the "Retry" button.
import { quotesWsService } from '../api/ws/quotesSocket';

// Active broker session helpers used to read and verify the current broker/account/epoch identity.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
} from '../state/activeBrokerSession';

// Presentation builder that converts raw `FeedHealthState` into UI copy, tone, and retry availability.
import { buildFeedHealthBannerModel } from './feedHealthPresentation';

// Feed-health runtime store getters and retry gate.
import {
  getFeedHealthRenderSnapshot,
  requestFeedHealthRetry,
  subscribeFeedHealth,
} from './feedHealthRuntime';

// Identity guard ensuring the banner never displays health state left over from a different broker session.
import { feedHealthStateMatchesIdentity } from './feedHealthState';
import { FONT_SIZE, FONT_WEIGHT } from '../ui/theme/typography';

// Props accepted by `<BrokerFeedHealthBanner />`.
type BrokerFeedHealthBannerProps = Readonly<{
  // Optional human-readable broker name override; falls back to `identity.brokerId` when omitted.
  brokerName?: string;

  // When `true`, renders a slightly shorter banner (`minHeight: 68`) with a smaller `17px` icon for tight UI headers.
  compact?: boolean;

  // Telemetry label passed to `FastPressable` to measure tap-to-action latency on the Retry button.
  latencyLabel: string;

  // Optional outer container style overrides (margins, positioning) from the parent screen.
  style?: StyleProp<ViewStyle>;
}>;

// Renders the broker-scoped market-data feed health alert banner in the UI when visible.
export function BrokerFeedHealthBanner({
  // Optional broker display name passed by the parent screen.
  brokerName,

  // Default `compact` layout mode to `false` (standard 76pt min-height banner).
  compact = false,

  // Latency telemetry identifier for the Retry button.
  latencyLabel,

  // Optional custom style from the parent screen.
  style,
}: BrokerFeedHealthBannerProps) {
  // Pull the translation function `t` for localizing UI strings.
  const { t } = useTranslation();

  // Pull the current theme palette `T` for primary, secondary, and muted text colors.
  const T = useTheme();

  // Subscribe to the notify-gated feed-health render snapshot so React only re-renders on status transitions.
  const state = useSyncExternalStore(
    // Register React's store-change listener with `feedHealthRuntime`.
    subscribeFeedHealth,

    // Client snapshot reader returning the stable `FeedHealthState` object.
    getFeedHealthRenderSnapshot,

    // Server/SSR snapshot reader returning the same stable `FeedHealthState` object.
    getFeedHealthRenderSnapshot,
  );

  // Capture the currently active broker session (if a user is signed in).
  const capture = captureActiveBrokerSession();

  // Extract the `{ brokerId, accountLogin, sessionEpoch }` identity tuple, or `null` when signed out.
  const identity = capture ? getActiveBrokerSessionIdentity(capture.session) : null;

  // Compute the UI presentation model whenever `brokerName`, `identity`, or `state` changes.
  const model = useMemo(() => {
    // Do not build a model if signed out or if the health state belongs to a different broker/account/epoch.
    if (!identity || !feedHealthStateMatchesIdentity(state, identity)) return null;

    // Build the banner UI model scoped to the provided `brokerName` or the active session's `brokerId`.
    return buildFeedHealthBannerModel(state, brokerName || identity.brokerId);
  }, [brokerName, identity, state]);

  // Handler invoked when the user presses the "Retry" button in the banner UI.
  const retry = useCallback(() => {
    // Abort if there is no identity, if the session changed since render, or if the state is not safely retryable.
    if (
      !identity ||
      !isActiveBrokerSessionCurrent(identity) ||
      !requestFeedHealthRetry(identity)
    ) {
      return;
    }

    // Trigger an immediate WebSocket connection attempt on the quotes service.
    quotesWsService.connect();
  }, [identity]);

  // If no model exists or the banner is marked hidden (`visible: false`), render nothing in the UI.
  if (!model?.visible) return null;

  // Determine whether the banner should use the red critical palette (`true`) or amber warning palette (`false`).
  const critical = model.tone === 'critical';

  // Pick the border, icon, and button accent color: `#EF4444` (red) for critical, `#F59E0B` (amber) for warning.
  const accent = critical ? '#EF4444' : '#F59E0B';

  // Format the last successful live tick timestamp into a readable local date/time string, or show a fallback message.
  const lastSuccess = model.lastSuccessAt
    ? new Date(model.lastSuccessAt).toLocaleString()
    : t('No successful live update yet');

  // Render the alert banner container, icon, 3-line status copy, and optional Retry button.
  return (
    // Outer banner box announced as an `"alert"` to screen readers, styled with a translucent red or amber tint.
    <View
      accessibilityRole="alert"
      style={[
        // Base horizontal row layout, padding, border width, and rounded corners.
        styles.banner,

        // Apply tighter vertical padding and min-height when `compact` is `true`.
        compact && styles.compactBanner,
        {
          // 10% opacity red background for critical outages, or 10% opacity amber background for delayed prices.
          backgroundColor: critical ? 'rgba(239,68,68,0.10)' : 'rgba(245,158,11,0.10)',

          // Solid red or amber 1px border around the banner card.
          borderColor: accent,
        },

        // Merge any caller-supplied layout style.
        style,
      ]}
    >
      {/* Left status icon: offline cloud for critical outages, clock outline for delayed/reconnecting states. */}
      <Ionicons
        name={critical ? 'cloud-offline-outline' : 'time-outline'}
        size={compact ? 17 : 19}
        color={accent}
      />

      {/* Middle text column flexing to fill available width between the icon and the Retry button. */}
      <View style={styles.copy}>
        {/* Line 1: Bold banner title ("Market Data Unavailable" or "Prices Delayed") followed by the broker label. */}
        <Text style={[styles.title, { color: T.text }]}>
          {t(model.title)} · {model.brokerLabel}
        </Text>

        {/* Line 2: Human-readable explanation of why the feed is delayed or unavailable. */}
        <Text style={[styles.reason, { color: T.textSub }]}>{t(model.reasonLabel)}</Text>

        {/* Line 3: Muted timestamp showing when the last valid live price update arrived. */}
        <Text style={[styles.lastSuccess, { color: T.textMuted }]}>
          {t('Last success')}: {lastSuccess}
        </Text>
      </View>

      {/* Right action control: render the "Retry" button only when `model.canRetry` is `true`. */}
      {model.canRetry ? (
        <FastPressable
          accessibilityRole="button"
          accessibilityLabel={t('Retry market data')}
          activateOnPressIn
          latencyLabel={latencyLabel}
          onPress={retry}
          style={[styles.retry, { borderColor: accent }]}
        >
          {/* Button label colored with the same red or amber accent as the banner border. */}
          <Text style={[styles.retryText, { color: accent }]}>{t('Retry')}</Text>
        </FastPressable>
      ) : null}
    </View>
  );
}

// Static stylesheet for the banner card, text hierarchy, and Retry button.
const styles = StyleSheet.create({
  // Default banner container layout (`minHeight: 76`, rounded 14px corners, horizontal row with 9px gap).
  banner: {
    minHeight: 76,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },

  // Compact variant with reduced height (`68`) and vertical padding (`8`).
  compactBanner: { minHeight: 68, paddingVertical: 8 },

  // Middle text column (`minWidth: 0` allows text wrapping inside a flex row without overflowing).
  copy: { flex: 1, minWidth: 0 },

  // Primary heading line style (12px bold).
  title: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },

  // Secondary reason line style (11px medium, 2px below title).
  reason: { marginTop: 2, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular },

  // Tertiary "Last success" timestamp line style (10px, 2px below reason).
  lastSuccess: { marginTop: 2, fontSize: FONT_SIZE.micro },

  // Outlined pill/rounded-rectangle style for the Retry button.
  retry: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },

  // Bold 11px label inside the Retry button.
  retryText: { fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium },
});
