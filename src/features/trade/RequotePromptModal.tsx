// =============================================================================
// FILE: src/features/trade/RequotePromptModal.tsx
//
// WHAT THIS FILE DOES:
//   Accessible requote confirmation modal for Instant Execution orders when the
//   server returns `REQUOTE` / `PRICE_CHANGED` / `10004` / `10020`. Shows the
//   original price vs the newly offered Bid/Ask price and lets the trader accept
//   the new price or decline.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TradeSide } from '../../domain/tradeSide';
import { FastPressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import type { ThemeColors } from '../../ui/theme/useTheme';
import { formatBackendPrice } from '../../utils/backendPrice';
import { resolveAcceptedRequotePrice } from './executionMode';

export { resolveAcceptedRequotePrice };

export interface RequotePromptState {
  visible: boolean;
  symbol: string;
  side: TradeSide;
  volume: number;
  originalPrice: number;
  offeredBid?: number;
  offeredAsk?: number;
  offeredPrice?: number;
  code: 'REQUOTE' | 'PRICE_CHANGED';
  message: string;
}

export const REQUOTE_PROMPT_INITIAL: RequotePromptState = {
  visible: false,
  symbol: '',
  side: 'buy',
  volume: 0,
  originalPrice: 0,
  code: 'REQUOTE',
  message: '',
};

export function RequotePromptModal({
  state,
  priceDecimals,
  T,
  isDark,
  t,
  onAccept,
  onDecline,
}: {
  state: RequotePromptState;
  priceDecimals: number;
  T: ThemeColors;
  isDark: boolean;
  t: (text: string) => string;
  onAccept: (acceptedPrice: number | undefined) => void;
  onDecline: () => void;
}) {
  const insets = useSafeAreaInsets();

  if (!state.visible) {
    return null;
  }

  const acceptedPrice = resolveAcceptedRequotePrice(state);
  const titleText = state.code === 'PRICE_CHANGED' ? t('Price Changed') : t('Requote');
  const sideLabel = state.side === 'buy' ? 'BUY' : 'SELL';
  const sideColor = state.side === 'buy' ? T.trading.buy.primary : T.trading.sell.primary;

  const originalFormatted =
    state.originalPrice > 0 ? formatBackendPrice(state.originalPrice, '--', priceDecimals) : '--';
  const offeredFormatted =
    acceptedPrice !== undefined ? formatBackendPrice(acceptedPrice, '--', priceDecimals) : '--';
  const bidFormatted =
    state.offeredBid !== undefined && state.offeredBid > 0
      ? formatBackendPrice(state.offeredBid, '--', priceDecimals)
      : null;
  const askFormatted =
    state.offeredAsk !== undefined && state.offeredAsk > 0
      ? formatBackendPrice(state.offeredAsk, '--', priceDecimals)
      : null;

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={state.visible}
      transparent
      presentationStyle="overFullScreen"
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      onRequestClose={onDecline}
      testID="requote-prompt-modal"
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: Math.max(24, insets.top + 12),
            paddingBottom: Math.max(24, insets.bottom + 12),
            paddingLeft: Math.max(24, insets.left + 16),
            paddingRight: Math.max(24, insets.right + 16),
          },
        ]}
      >
        <View
          style={[
            styles.card,
            {
              backgroundColor: T.glass2,
              borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
            },
          ]}
          accessibilityViewIsModal
        >
          <View style={styles.headerRow}>
            <View style={[styles.iconBadge, { backgroundColor: isDark ? 'rgba(245,158,11,0.16)' : 'rgba(245,158,11,0.12)' }]}>
              <Ionicons name="swap-vertical" size={20} color="#F59E0B" />
            </View>
            <View style={styles.headerCopy}>
              <Text style={[styles.title, { color: T.text }]}>{titleText}</Text>
              <Text style={[styles.subtitle, { color: T.textSub }]}>
                {state.symbol.replace(/\//g, '')} ·{' '}
                <Text style={{ color: sideColor, fontWeight: FONT_WEIGHT.semibold }}>{sideLabel}</Text> ·{' '}
                {state.volume.toFixed(2)} {t('Lots')}
              </Text>
            </View>
          </View>

          <Text style={[styles.message, { color: T.textSub }]}>
            {state.message || t('The market price changed before execution. Review the updated quote below.')}
          </Text>

          <View style={[styles.quoteBox, { borderColor: T.border, backgroundColor: T.glass1 }]}>
            <View style={styles.quoteRow}>
              <Text style={[styles.quoteLabel, { color: T.textSub }]}>{t('Original Price')}</Text>
              <Text style={[styles.quoteValue, { color: T.text }]}>{originalFormatted}</Text>
            </View>
            <View style={[styles.divider, { backgroundColor: T.border }]} />
            <View style={styles.quoteRow}>
              <Text style={[styles.quoteLabel, { color: T.textSub }]}>{t('Offered Price')}</Text>
              <Text style={[styles.quoteValue, { color: sideColor }]}>{offeredFormatted}</Text>
            </View>
            {bidFormatted !== null || askFormatted !== null ? (
              <>
                <View style={[styles.divider, { backgroundColor: T.border }]} />
                <View style={styles.quoteRow}>
                  <Text style={[styles.quoteLabel, { color: T.textSub }]}>{t('Bid / Ask')}</Text>
                  <Text style={[styles.quoteValue, { color: T.text }]}>
                    {bidFormatted ?? '--'} / {askFormatted ?? '--'}
                  </Text>
                </View>
              </>
            ) : null}
          </View>

          <View style={styles.actionsRow}>
            <FastPressable
              style={[styles.button, styles.declineBtn, { borderColor: T.border, backgroundColor: T.glass1 }]}
              onPress={onDecline}
              accessibilityRole="button"
              accessibilityLabel={t('Decline')}
              latencyLabel="orderTicket.requote.decline"
              testID="requote-decline-button"
            >
              <Text style={[styles.buttonText, { color: T.text }]}>{t('Decline')}</Text>
            </FastPressable>

            <FastPressable
              style={[styles.button, styles.acceptBtn, { backgroundColor: sideColor }]}
              onPress={() => onAccept(acceptedPrice)}
              accessibilityRole="button"
              accessibilityLabel={t('Accept New Price')}
              latencyLabel="orderTicket.requote.accept"
              testID="requote-accept-button"
            >
              <Text style={[styles.buttonText, { color: '#FFFFFF' }]}>{t('Accept New Price')}</Text>
            </FastPressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 370,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.semibold,
  },
  subtitle: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },
  message: {
    fontSize: FONT_SIZE.sm,
    lineHeight: 19,
  },
  quoteBox: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  quoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  quoteLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },
  quoteValue: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  button: {
    flex: 1,
    minHeight: 44,
    paddingVertical: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  declineBtn: {
    borderWidth: 1,
  },
  acceptBtn: {},
  buttonText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
  },
});
