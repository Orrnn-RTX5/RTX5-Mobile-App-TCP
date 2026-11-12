// =============================================================================
// FILE: OneClickRiskDisclaimerOverlay.tsx
//
// The "One-Click Trading" warning pop-up on the chart screen. With one-click trading on, a single
// tap on BUY or SELL sends a real market order at once, with no "are you sure?" step. Before the
// user turns this on, the chart screen shows this pop-up. It shows a lightning icon, the title, a
// "HIGH RISK" badge, a short warning text, a check box to accept the terms, and two buttons:
// "Cancel" and "Accept & Enable". "Accept & Enable" works only while the box is ticked. Cancel, a
// tap on the dark background, and the Android back button all close it without turning one-click
// trading on. The pop-up only reports the choice; the chart screen (ChartScreen.native.tsx) saves
// it.
// =============================================================================

// Imports: icons, React, React Native parts, SVG drawing (for the lightning icon), translation and
// the fast button.
import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

/**
 * Props: whether the pop-up is open, the theme, and what to do on cancel and on accept.
 */
export type OneClickRiskDisclaimerOverlayProps = Readonly<{
  visible: boolean;
  isDark: boolean;
  onCancel: () => void;
  onAccept: () => void;
}>;

/**
 * The warning pop-up. memo = skip redrawing when the props did not change.
 */
export const OneClickRiskDisclaimerOverlay = memo(function OneClickRiskDisclaimerOverlay({
  visible,
  isDark,
  onCancel,
  onAccept,
}: OneClickRiskDisclaimerOverlayProps) {
  // The translate function: turns an English text into the user's language.
  const { t } = useTranslation();
  // useState = a value the component remembers; changing it redraws. Whether the "I accept" box is
  // ticked. It starts ticked.
  const [acknowledged, setAcknowledged] = useState(true);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Each time the pop-up opens, the box is ticked again.
  useEffect(() => {
    if (visible) {
      setAcknowledged(true);
    }
  }, [visible]);

  // While the pop-up is open, the Android back button cancels it.
  useEffect(() => {
    if (!visible) return undefined;
    // Returning true tells Android the back press is handled, so it does not leave the screen.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onCancel();
      return true;
    });
    return () => subscription.remove();
  }, [onCancel, visible]);

  // Closed: draw nothing.
  if (!visible) {
    return null;
  }

  // Colors for dark and light theme: card, texts, the amber warning parts and the cancel button.
  const cardBg = isDark ? '#161A23' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.08)';
  const titleColor = isDark ? '#F8FAFC' : '#0F172A';
  const bodyColor = isDark ? '#94A3B8' : '#475569';
  const checkLabelColor = isDark ? '#E2E8F0' : '#1E293B';
  const warningBg = isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFBEB';
  const warningBorder = isDark ? 'rgba(245, 158, 11, 0.28)' : '#FDE68A';
  const warningText = isDark ? '#FCD34D' : '#B45309';
  const warningAccent = isDark ? '#F59E0B' : '#D97706';
  const cancelBg = isDark ? 'rgba(255, 255, 255, 0.06)' : '#F1F5F9';
  const cancelText = isDark ? '#CBD5E1' : '#334155';

  return (
    // Full-screen layer that centers the card above the chart.
    <View style={styles.root} pointerEvents="box-none" testID="one-click-risk-disclaimer-overlay">
      {/* Dark see-through background. Tapping it cancels. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Close disclaimer')}
        style={styles.backdrop}
        onPress={onCancel}
        unstable_pressDelay={0}
      />

      {/* The card. */}
      <View
        style={[
          styles.card,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
          },
        ]}
      >
        {/* Top row: icon and title on the left, "HIGH RISK" badge on the right. */}
        {/* Compact Header */}
        <View style={styles.headerRow}>
          <View style={styles.headerTitleGroup}>
            {/* Small amber box with a lightning bolt, drawn as an SVG shape. */}
            <View style={[styles.iconBadge, { backgroundColor: warningBg, borderColor: warningBorder }]}>
              <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M13.6 2.6L5.6 13.4H11.7L10.4 21.4L18.4 10.6H12.3L13.6 2.6Z"
                  fill={warningAccent}
                  stroke={warningAccent}
                  strokeWidth="0.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </View>
            {/* "One-Click Trading" title. */}
            <Text style={[styles.title, { color: titleColor }]}>
              {t('One-Click Trading')}
            </Text>
          </View>

          {/* Round amber "HIGH RISK" badge with a warning icon. */}
          <View style={[styles.riskPill, { backgroundColor: warningBg, borderColor: warningBorder }]}>
            <Ionicons name="warning" size={11} color={warningAccent} />
            <Text style={[styles.riskPillText, { color: warningText }]}>
              {t('HIGH RISK')}
            </Text>
          </View>
        </View>

        {/* Warning text: orders go out at once at the current market price and can be risky because
            prices move fast and the filled price can differ (slippage). */}
        {/* Concise Risk Notice */}
        <Text style={[styles.bodyText, { color: bodyColor }]}>
          {t(
            'Tapping BUY or SELL submits a live market order immediately without secondary confirmation. Orders execute at the prevailing market price and carry high risk from volatility and slippage.',
          )}
        </Text>

        {/* Check box row. Tapping anywhere on it ticks or unticks the box. */}
        {/* Acknowledgment Checkbox */}
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: acknowledged }}
          accessibilityLabel={t('I understand the high risks and accept the One-Click Trading terms')}
          style={styles.checkboxRow}
          onPress={() => setAcknowledged((prev) => !prev)}
          unstable_pressDelay={0}
        >
          {/* The box itself: blue with a white tick when ticked, an empty outline when not. */}
          <View
            style={[
              styles.checkboxBox,
              acknowledged
                ? styles.checkboxBoxChecked
                : {
                    borderColor: isDark ? '#475569' : '#94A3B8',
                    backgroundColor: 'transparent',
                  },
            ]}
          >
            {acknowledged ? <Ionicons name="checkmark" size={13} color="#FFFFFF" /> : null}
          </View>
          {/* Text next to the box. */}
          <Text style={[styles.checkboxLabel, { color: checkLabelColor }]}>
            {t('I accept these terms and assume full responsibility for instant orders.')}
          </Text>
        </Pressable>

        {/* Row with the two buttons, equal width. */}
        {/* Action Buttons */}
        <View style={styles.actionsRow}>
          {/* "Cancel" button: closes without turning one-click trading on. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Decline')}
            style={[styles.actionBtn, { backgroundColor: cancelBg }]}
            onPress={onCancel}
            unstable_pressDelay={0}
          >
            <Text style={[styles.cancelBtnText, { color: cancelText }]}>{t('Cancel')}</Text>
          </Pressable>

          {/* Blue "Accept & Enable" button. Faded and disabled while the box is not ticked. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Accept & Enable')}
            accessibilityState={{ disabled: !acknowledged }}
            disabled={!acknowledged}
            style={[
              styles.actionBtn,
              styles.acceptBtn,
              !acknowledged && styles.acceptBtnDisabled,
            ]}
            onPress={() => {
              // Extra guard: never accept without the tick.
              if (!acknowledged) return;
              onAccept();
            }}
            unstable_pressDelay={0}
          >
            <Text style={styles.acceptBtnText}>{t('Accept & Enable')}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
});

// Styles of the pop-up.
const styles = StyleSheet.create({
  // Full-screen layer above the chart that centers the card.
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 95,
    elevation: 95,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  // Dark see-through background over the whole screen.
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(2, 6, 23, 0.62)',
  },
  // White or dark card, at most 360 points wide, with round corners and a shadow.
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 20,
    elevation: 14,
  },
  // Top row layout, and the group of icon plus title.
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flexShrink: 1,
  },
  // Small rounded box around the lightning icon.
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Round "HIGH RISK" badge and its small bold text.
  riskPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  riskPillText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  // Title text and warning text.
  title: {
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  bodyText: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 12,
  },
  // Check box row, the box, its blue ticked look, and its label.
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 4,
    marginBottom: 14,
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxBoxChecked: {
    backgroundColor: '#2962FF',
    borderColor: '#2962FF',
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '600',
  },
  // Button row and the shared button shape.
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Cancel text, the blue accept button, its faded disabled look, and its white text.
  cancelBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  acceptBtn: {
    backgroundColor: '#2962FF',
  },
  acceptBtnDisabled: {
    opacity: 0.42,
  },
  acceptBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
});
