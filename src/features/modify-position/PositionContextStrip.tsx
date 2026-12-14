// Hero summary card shown at the top of the Modify Position sheet.
// It gives the trader instant context about the active position (or pending
// order) before they change the Stop Loss / Take Profit levels.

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
  palette,
  isDark,
  compact = false,
}: PositionContextStripProps) {
  const isBuy = position.side === 'BUY';
  const isPending = kind === 'pending-order';

  // Pending orders show their full order type; open positions show BUY/SELL.
  const sideLabel = isPending && position.orderType
    ? position.orderType.replace(/_/g, ' ').toUpperCase()
    : position.side;

  // Live P&L only for open positions with a broker-reported finite value.
  const livePnl: number | null = kind === 'position'
    && position.pnlReported !== false
    && typeof position.pnl === 'number'
    && Number.isFinite(position.pnl)
    ? position.pnl
    : null;

  const livePrice: number | null = liveMarketPrice !== null && liveMarketPrice > 0
    ? liveMarketPrice
    : null;
  const hasLivePrice = livePrice !== null;

  const isFavorable = livePrice !== null && (isBuy
    ? livePrice > position.openPrice
    : livePrice < position.openPrice);
  const livePriceColor = kind === 'position'
    && livePrice !== null
    && livePrice !== position.openPrice
    ? (isFavorable ? palette.profitText : palette.lossText)
    : palette.metaText;

  // Signed points from the open price, favour-positive for the position side.
  const signedPts: number | null = !compact
    && kind === 'position'
    && livePrice !== null
    && digits !== null
    && position.openPrice > 0
    ? Math.round(
      (isBuy ? livePrice - position.openPrice : position.openPrice - livePrice)
      * Math.pow(10, digits),
    )
    : null;
  const showDelta = signedPts !== null && signedPts !== 0;

  return (
    <View
      style={[
        styles.shadowWrapper,
        {
          shadowOpacity: isDark ? 0 : 0.06,
          elevation: isDark ? 0 : 2,
          backgroundColor: isDark ? 'transparent' : palette.cardBg,
        },
      ]}
    >
      <View
        style={[styles.container, { borderColor: palette.heroBorder }]}
      >
      <LinearGradient
        colors={isBuy
          ? [palette.heroBuyGradientStart, palette.heroBuyGradientEnd]
          : [palette.heroSellGradientStart, palette.heroSellGradientEnd]}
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
              paddingVertical: compact ? 8 : 10,
              gap: compact ? 6 : 8,
            },
          ]}
        >
          {/* Top row: identity on the left, live P&L or status on the right. */}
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
                  style={[
                    styles.sidePillText,
                    {
                      color: isBuy ? palette.sideBuyText : palette.sideSellText,
                      fontSize: FONT_SIZE.micro,
                      fontWeight: FONT_WEIGHT.bold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {sideLabel}
                </Text>
              </View>

              <Text
                style={[
                  styles.volumeText,
                  {
                    color: palette.titleText,
                    fontSize: FONT_SIZE.sm,
                    fontWeight: FONT_WEIGHT.semibold,
                    fontFamily: FONT_FAMILY.mono,
                  },
                ]}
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
                  style={[
                    styles.ticketText,
                    {
                      color: palette.metaText,
                      fontSize: FONT_SIZE.micro,
                      fontFamily: FONT_FAMILY.mono,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {`#${position.id}`}
                </Text>
              </View>
            </View>

            <View style={styles.rightGroup}>
              {livePnl !== null ? (
                <View style={styles.pnlStack}>
                  {!compact ? (
                    <Text
                      style={[
                        styles.pnlLabel,
                        {
                          color: palette.unitText,
                          fontSize: FONT_SIZE.nano,
                          fontWeight: FONT_WEIGHT.semibold,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      P&L
                    </Text>
                  ) : null}
                  <Text
                    style={[
                      styles.pnlValue,
                      {
                        color: livePnl >= 0 ? palette.profitText : palette.lossText,
                        fontSize: FONT_SIZE.md,
                        fontWeight: FONT_WEIGHT.bold,
                        fontFamily: FONT_FAMILY.mono,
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
                  <Ionicons name="time-outline" size={11} color={palette.metaText} />
                  <Text
                    style={[
                      styles.pendingText,
                      {
                        color: palette.metaText,
                        fontSize: FONT_SIZE.micro,
                        fontWeight: FONT_WEIGHT.semibold,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    PENDING
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {/* Hairline divider between identity and price telemetry. */}
          <View
            style={[
              styles.divider,
              { backgroundColor: palette.heroDivider },
            ]}
          />

          {/* Bottom row: open price progression and SL/TP status pills. */}
          <View style={styles.bottomRow}>
            <View style={styles.bottomLeft}>
              <Text
                style={[
                  styles.microLabel,
                  {
                    color: palette.unitText,
                    fontSize: FONT_SIZE.nano,
                    fontWeight: FONT_WEIGHT.semibold,
                  },
                ]}
                numberOfLines={1}
              >
                {isPending ? 'TRIGGER' : 'OPEN'}
              </Text>
              <Text
                style={[
                  styles.priceText,
                  {
                    color: palette.titleText,
                    fontSize: FONT_SIZE.xs,
                    fontWeight: FONT_WEIGHT.semibold,
                    fontFamily: FONT_FAMILY.mono,
                  },
                ]}
                numberOfLines={1}
              >
                {formatPriceWithDigits(position.openPrice, digits)}
              </Text>
              {hasLivePrice && livePrice !== null ? (
                <>
                  <Ionicons name="arrow-forward" size={11} color={palette.unitText} />
                  <Text
                    style={[
                      styles.priceText,
                      {
                        color: livePriceColor,
                        fontSize: FONT_SIZE.xs,
                        fontWeight: FONT_WEIGHT.semibold,
                        fontFamily: FONT_FAMILY.mono,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {formatPriceWithDigits(livePrice, digits)}
                  </Text>
                  {showDelta && signedPts !== null ? (
                    <Text
                      style={[
                        styles.deltaText,
                        {
                          color: signedPts >= 0 ? palette.profitText : palette.lossText,
                          fontSize: FONT_SIZE.nano,
                          fontWeight: FONT_WEIGHT.semibold,
                          fontFamily: FONT_FAMILY.mono,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {`${signedPts >= 0 ? '+' : ''}${signedPts}p`}
                    </Text>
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
                  style={[
                    styles.protectionText,
                    {
                      color: hasSl ? palette.slSoftBadgeText : palette.unitText,
                      fontSize: FONT_SIZE.micro,
                      fontWeight: FONT_WEIGHT.bold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  SL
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
                  style={[
                    styles.protectionText,
                    {
                      color: hasTp ? palette.tpSoftBadgeText : palette.unitText,
                      fontSize: FONT_SIZE.micro,
                      fontWeight: FONT_WEIGHT.bold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  TP
                </Text>
              </View>
            </View>
          </View>
        </View>
      </LinearGradient>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  shadowWrapper: {
    borderRadius: 16,
    shadowColor: '#0F172A',
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  container: {
    borderRadius: 16,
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
    paddingHorizontal: 12,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
    flexWrap: 'nowrap',
    minWidth: 0,
  },
  rightGroup: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  pnlStack: {
    alignItems: 'flex-end',
    gap: 1,
  },
  pnlLabel: {
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
  pnlValue: {
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  pendingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  pendingText: {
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
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    includeFontPadding: false,
  },
  volumeText: {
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
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bottomLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
  },
  microLabel: {
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
  priceText: {
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
    flexShrink: 1,
  },
  deltaText: {
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  bottomRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  protectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  protectionDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  protectionText: {
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
});
