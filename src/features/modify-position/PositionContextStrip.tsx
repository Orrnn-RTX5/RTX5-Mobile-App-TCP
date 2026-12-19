// Executive position summary card shown at the top of the Modify Position sheet.
// Gives the trader immediate institutional context: direction, volume, ticket,
// floating P&L, entry-to-live market progression, and active protection levels.

import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';

import { formatLivePositionPnl } from '../trade/livePositionMetrics';
import {
  FONT_FAMILY,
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

  // Signed points from the entry price, favor-positive for the position side.
  const signedPts: number | null =
    kind === 'position' &&
    livePrice !== null &&
    digits !== null &&
    position.openPrice > 0
      ? Math.round(
          (isBuy ? livePrice - position.openPrice : position.openPrice - livePrice) *
            Math.pow(10, digits),
        )
      : null;
  const showDelta = signedPts !== null && signedPts !== 0;

  const resolvedSlText =
    hasSl && slPrice !== null && slPrice > 0
      ? formatPriceWithDigits(slPrice, digits)
      : null;
  const resolvedTpText =
    hasTp && tpPrice !== null && tpPrice > 0
      ? formatPriceWithDigits(tpPrice, digits)
      : null;

  return (
    <View style={[styles.container, { borderColor: palette.heroBorder }]}>
      <LinearGradient
        colors={
          isBuy
            ? [palette.heroBuyGradientStart, palette.heroBuyGradientEnd]
            : [palette.heroSellGradientStart, palette.heroSellGradientEnd]
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
      >
        {/* Crisp directional accent bar flush along the left edge. */}
        <View
          style={[
            styles.accentBar,
            { backgroundColor: isBuy ? palette.buyBtnBg : palette.sellBtnBg },
          ]}
        />

        <View
          style={[
            styles.content,
            {
              paddingVertical: compact ? 10 : 12,
              gap: compact ? 8 : 10,
            },
          ]}
        >
          {/* Top row: directional identity + lot size + ticket on left, Floating P&L on right. */}
          <View style={styles.topRow}>
            <View style={styles.topLeft}>
              <View
                style={[
                  styles.sidePill,
                  {
                    backgroundColor: isBuy ? palette.sideBuyBg : palette.sideSellBg,
                    borderColor: isBuy ? palette.sideBuyBorder : palette.sideSellBorder,
                  },
                ]}
              >
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[
                    styles.sidePillText,
                    { color: isBuy ? palette.sideBuyText : palette.sideSellText },
                  ]}
                  numberOfLines={1}
                >
                  {sideLabel}
                </Text>
              </View>

              <Text
                maxFontSizeMultiplier={1.35}
                style={[styles.volumeText, { color: palette.titleText }]}
                numberOfLines={1}
              >
                {`${formatVolumeShort(position.volume)} lots`}
              </Text>

              <View
                style={[
                  styles.ticketPill,
                  {
                    backgroundColor: palette.metricPillBg,
                    borderColor: palette.metricPillBorder,
                  },
                ]}
              >
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[styles.ticketText, { color: palette.metaText }]}
                  numberOfLines={1}
                >
                  {`#${position.id}`}
                </Text>
              </View>
            </View>

            <View style={styles.rightGroup}>
              {livePnl !== null ? (
                <View style={styles.pnlStack}>
                  <Text
                    maxFontSizeMultiplier={1.35}
                    style={[styles.pnlLabel, { color: palette.unitText }]}
                    numberOfLines={1}
                  >
                    FLOATING P&L
                  </Text>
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
                </View>
              ) : isPending ? (
                <View
                  style={[
                    styles.pendingPill,
                    {
                      backgroundColor: palette.metricPillBg,
                      borderColor: palette.metricPillBorder,
                    },
                  ]}
                >
                  <Ionicons name="time-outline" size={12} color={palette.metaText} />
                  <Text
                    maxFontSizeMultiplier={1.35}
                    style={[styles.pendingText, { color: palette.metaText }]}
                    numberOfLines={1}
                  >
                    PENDING
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {/* Hairline divider between position identity and market telemetry. */}
          <View style={[styles.divider, { backgroundColor: palette.heroDivider }]} />

          {/* Bottom telemetry bar: Entry -> Live market + signed pts delta on left, Stop Loss & Take Profit status on right. */}
          <View style={styles.bottomRow}>
            <View style={styles.bottomLeft}>
              <Text
                maxFontSizeMultiplier={1.35}
                style={[styles.microLabel, { color: palette.unitText }]}
                numberOfLines={1}
              >
                {isPending ? 'TRIGGER' : 'ENTRY'}
              </Text>
              <Text
                maxFontSizeMultiplier={1.35}
                style={[styles.priceText, { color: palette.titleText }]}
                numberOfLines={1}
              >
                {formatPriceWithDigits(position.openPrice, digits)}
              </Text>
              {hasLivePrice && livePrice !== null ? (
                <>
                  <Ionicons name="arrow-forward" size={11} color={palette.unitText} />
                  <Text
                    maxFontSizeMultiplier={1.35}
                    style={[styles.priceText, { color: livePriceColor }]}
                    numberOfLines={1}
                  >
                    {formatPriceWithDigits(livePrice, digits)}
                  </Text>
                  {showDelta && signedPts !== null ? (
                    <View
                      style={[
                        styles.deltaChip,
                        {
                          backgroundColor:
                            signedPts >= 0 ? palette.tpSoftBadgeBg : palette.slSoftBadgeBg,
                        },
                      ]}
                    >
                      <Text
                        maxFontSizeMultiplier={1.3}
                        style={[
                          styles.deltaText,
                          {
                            color: signedPts >= 0 ? palette.profitText : palette.lossText,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {`${signedPts >= 0 ? '+' : ''}${signedPts} pts`}
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : null}
            </View>

            <View style={styles.bottomRight}>
              <View
                style={[
                  styles.protectionPill,
                  {
                    backgroundColor: hasSl ? palette.slSoftBadgeBg : palette.metricPillBg,
                    borderColor: hasSl ? palette.slSurfaceBorder : palette.metricPillBorder,
                  },
                ]}
              >
                <View
                  style={[
                    styles.protectionDot,
                    {
                      backgroundColor: hasSl ? palette.slAccent : palette.unitText,
                      opacity: hasSl ? 1 : 0.45,
                    },
                  ]}
                />
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[
                    styles.protectionText,
                    { color: hasSl ? palette.slSoftBadgeText : palette.unitText },
                  ]}
                  numberOfLines={1}
                >
                  {resolvedSlText ? `Stop ${resolvedSlText}` : 'Stop Loss'}
                </Text>
              </View>

              <View
                style={[
                  styles.protectionPill,
                  {
                    backgroundColor: hasTp ? palette.tpSoftBadgeBg : palette.metricPillBg,
                    borderColor: hasTp ? palette.tpSurfaceBorder : palette.metricPillBorder,
                  },
                ]}
              >
                <View
                  style={[
                    styles.protectionDot,
                    {
                      backgroundColor: hasTp ? palette.tpAccent : palette.unitText,
                      opacity: hasTp ? 1 : 0.45,
                    },
                  ]}
                />
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[
                    styles.protectionText,
                    { color: hasTp ? palette.tpSoftBadgeText : palette.unitText },
                  ]}
                  numberOfLines={1}
                >
                  {resolvedTpText ? `Target ${resolvedTpText}` : 'Take Profit'}
                </Text>
              </View>
            </View>
          </View>
        </View>
      </LinearGradient>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  accentBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
    zIndex: 1,
  },
  content: {
    paddingLeft: 15,
    paddingRight: 13,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  rightGroup: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  pnlStack: {
    alignItems: 'flex-end',
    gap: 2,
  },
  pnlLabel: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
  pnlValue: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.bold,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  pendingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pendingText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
  sidePill: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sidePillText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.bold,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    includeFontPadding: false,
  },
  volumeText: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
    flexShrink: 1,
  },
  ticketPill: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ticketText: {
    fontSize: FONT_SIZE.micro,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  bottomRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
    rowGap: 7,
  },
  bottomLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
    flexShrink: 1,
    minWidth: 0,
  },
  microLabel: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
  priceText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
    flexShrink: 1,
  },
  deltaChip: {
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  deltaText: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.semibold,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  bottomRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flexShrink: 1,
  },
  protectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    flexShrink: 1,
  },
  protectionDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    flexShrink: 0,
  },
  protectionText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    letterSpacing: 0.2,
    includeFontPadding: false,
    flexShrink: 1,
  },
});
