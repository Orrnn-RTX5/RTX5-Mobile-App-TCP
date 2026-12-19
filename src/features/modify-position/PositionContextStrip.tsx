// Plain full-bleed position telemetry strip shown at the top of the Modify Position screen.
// Displays only essential trading context: direction + lot size, entry-to-live
// market progression, floating P&L, and active stop/target levels.

import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatLivePositionPnl } from '../trade/livePositionMetrics';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  TABULAR_NUMS,
} from '../../ui/theme/typography';
import type { ModifyPositionPalette } from './theme';
import type { ModifyPositionModalKind, ModifyPositionTarget } from './types';
import { formatPriceWithDigits } from './utils/protectionMath';

export interface PositionContextStripProps {
  kind: ModifyPositionModalKind;
  position: ModifyPositionTarget;
  digits: number | null;
  liveMarketPrice: number | null;
  hasSl: boolean;
  hasTp: boolean;
  slPrice?: number | null;
  tpPrice?: number | null;
  palette: ModifyPositionPalette;
  isDark: boolean;
  compact?: boolean;
}

// Short lot text with up to 3 meaningful decimals and no floating point noise.
function formatVolumeShort(volume: number): string {
  if (!Number.isFinite(volume)) {
    return '0';
  }
  const trimmed = volume
    .toFixed(3)
    .replace(/0+$/, '')
    .replace(/\.$/, '');
  return trimmed === '-0' ? '0' : trimmed;
}

export const PositionContextStrip = memo(function PositionContextStrip({
  kind,
  position,
  digits,
  liveMarketPrice,
  hasSl,
  hasTp,
  slPrice = null,
  tpPrice = null,
  palette,
  isDark,
  compact = false,
}: PositionContextStripProps) {
  void isDark;
  const isBuy = position.side === 'BUY';
  const isPending = kind === 'pending-order';

  // Pending orders show their full order type; open positions show BUY/SELL.
  const sideLabel =
    isPending && position.orderType
      ? position.orderType.replace(/_/g, ' ').toUpperCase()
      : position.side;

  // Live P&L only for open positions with a broker-reported finite value.
  const livePnl: number | null =
    kind === 'position' &&
    position.pnlReported !== false &&
    typeof position.pnl === 'number' &&
    Number.isFinite(position.pnl)
      ? position.pnl
      : null;

  const livePrice: number | null =
    liveMarketPrice !== null && liveMarketPrice > 0 ? liveMarketPrice : null;
  const hasLivePrice = livePrice !== null;

  const isFavorable =
    livePrice !== null &&
    (isBuy ? livePrice > position.openPrice : livePrice < position.openPrice);
  const livePriceColor =
    kind === 'position' && livePrice !== null && livePrice !== position.openPrice
      ? isFavorable
        ? palette.profitText
        : palette.lossText
      : palette.metaText;

  const resolvedSlText =
    hasSl && slPrice !== null && slPrice > 0
      ? formatPriceWithDigits(slPrice, digits)
      : null;
  const resolvedTpText =
    hasTp && tpPrice !== null && tpPrice > 0
      ? formatPriceWithDigits(tpPrice, digits)
      : null;

  return (
    <View
      style={[
        styles.container,
        {
          borderBottomColor: palette.divider,
          paddingVertical: compact ? 8 : 10,
        },
      ]}
    >
      <View style={styles.mainRow}>
        {/* Left stack: semantic direction + volume, and entry -> live progression. */}
        <View style={styles.leftStack}>
          <View style={styles.identityLine}>
            <Text
              maxFontSizeMultiplier={1.35}
              style={[
                styles.sideVolumeText,
                { color: isBuy ? palette.sideBuyText : palette.sideSellText },
              ]}
              numberOfLines={1}
            >
              {`${sideLabel} ${formatVolumeShort(position.volume)}`}
            </Text>
            <Text
              maxFontSizeMultiplier={1.35}
              style={[styles.lotsUnitText, { color: palette.metaText }]}
              numberOfLines={1}
            >
              lots
            </Text>
          </View>

          <View style={styles.priceProgressionLine}>
            <Text
              maxFontSizeMultiplier={1.35}
              style={[styles.priceText, { color: palette.metaText }]}
              numberOfLines={1}
            >
              {formatPriceWithDigits(position.openPrice, digits)}
            </Text>
            {hasLivePrice && livePrice !== null ? (
              <>
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[styles.arrowText, { color: palette.unitText }]}
                  numberOfLines={1}
                >
                  →
                </Text>
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[styles.livePriceText, { color: livePriceColor }]}
                  numberOfLines={1}
                >
                  {formatPriceWithDigits(livePrice, digits)}
                </Text>
              </>
            ) : null}
          </View>
        </View>

        {/* Right stack: bold floating P&L (or PENDING). */}
        <View style={styles.rightStack}>
          {livePnl !== null ? (
            <Text
              maxFontSizeMultiplier={1.3}
              style={[
                styles.pnlValue,
                {
                  color: livePnl >= 0 ? palette.profitText : palette.lossText,
                },
              ]}
              numberOfLines={1}
            >
              {formatLivePositionPnl(livePnl)}
            </Text>
          ) : isPending ? (
            <Text
              maxFontSizeMultiplier={1.35}
              style={[styles.pendingText, { color: palette.metaText }]}
              numberOfLines={1}
            >
              PENDING
            </Text>
          ) : null}
        </View>
      </View>

      {/* Active protection levels inline text: dot-free with subtle semantic value tint. */}
      {hasSl || hasTp ? (
        <View style={styles.protectionLine}>
          {hasSl ? (
            <Text
              maxFontSizeMultiplier={1.35}
              style={[styles.protectionItem, { color: palette.metaText }]}
              numberOfLines={1}
            >
              {resolvedSlText ? (
                <>
                  {'Stop '}
                  <Text style={[styles.protectionValue, { color: palette.lossText }]}>
                    {resolvedSlText}
                  </Text>
                </>
              ) : (
                'Stop Loss'
              )}
            </Text>
          ) : null}
          {hasSl && hasTp ? (
            <Text
              maxFontSizeMultiplier={1.35}
              style={[styles.protectionSep, { color: palette.unitText }]}
              numberOfLines={1}
            >
              ·
            </Text>
          ) : null}
          {hasTp ? (
            <Text
              maxFontSizeMultiplier={1.35}
              style={[styles.protectionItem, { color: palette.metaText }]}
              numberOfLines={1}
            >
              {resolvedTpText ? (
                <>
                  {'Target '}
                  <Text style={[styles.protectionValue, { color: palette.profitText }]}>
                    {resolvedTpText}
                  </Text>
                </>
              ) : (
                'Take Profit'
              )}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    backgroundColor: 'transparent',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  leftStack: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  identityLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 5,
  },
  sideVolumeText: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.1,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
    flexShrink: 1,
  },
  lotsUnitText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    includeFontPadding: false,
  },
  priceProgressionLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
  },
  priceText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  arrowText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    includeFontPadding: false,
  },
  livePriceText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  rightStack: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    flexShrink: 0,
    gap: 2,
  },
  pnlValue: {
    fontSize: FONT_SIZE.hero,
    fontWeight: FONT_WEIGHT.bold,
    letterSpacing: -0.5,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  pendingText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
  protectionLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  protectionItem: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  protectionValue: {
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  protectionSep: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    includeFontPadding: false,
  },
});
