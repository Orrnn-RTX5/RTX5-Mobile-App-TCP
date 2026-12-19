// Institutional two-sided live Bid / Spread / Ask execution quote deck for the
// Modify Position sheet. Subscribes directly to the symbol's live quote stream
// so high-frequency market ticks never trigger parent form re-renders.

import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import {
  FONT_FAMILY,
  FONT_SIZE,
  FONT_WEIGHT,
  TABULAR_NUMS,
} from '../../ui/theme/typography';
import type { ModifyPositionPalette } from './theme';
import {
  computeSpreadPoints,
  splitQuotePriceParts,
} from './utils/protectionMath';

export interface LiveQuoteStripProps {
  symbol: string;
  openPrice: number;
  digits: number | null;
  active: boolean;
  palette: ModifyPositionPalette;
}

export const LiveQuoteStrip = memo(function LiveQuoteStrip({
  symbol,
  openPrice,
  digits,
  active,
  palette,
}: LiveQuoteStripProps) {
  // Read the newest quote snapshot on a low-latency 80ms cadence.
  const snapshot = useLiveQuoteSnapshot(symbol, active, 80);

  // Fall back to the opening price until the first live tick arrives.
  const liveBid = snapshot?.bid;
  const liveAsk = snapshot?.ask;
  const bid = typeof liveBid === 'number' && liveBid > 0 ? liveBid : openPrice;
  const ask = typeof liveAsk === 'number' && liveAsk > 0 ? liveAsk : openPrice;

  // Split each price so its trailing pip digits carry bold emphasis.
  const bidParts = splitQuotePriceParts(bid, digits);
  const askParts = splitQuotePriceParts(ask, digits);

  // Compute the live spread in points for the center pill.
  const spreadPts = computeSpreadPoints(bid, ask, digits);

  return (
    <View
      style={[
        styles.deck,
        {
          backgroundColor: palette.cardBg,
          borderColor: palette.cardBorder,
        },
      ]}
    >
      {/* Left recessed BID tile */}
      <View
        style={[
          styles.quoteTile,
          {
            backgroundColor: palette.slSurfaceBg,
            borderColor: palette.slSurfaceBorder,
          },
        ]}
      >
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.eyebrowText, { color: palette.quoteBidEmphasis }]}
        >
          BID
        </Text>
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={styles.priceLine}
        >
          <Text style={[styles.pricePrefix, { color: palette.quoteBidEmphasis }]}>
            {bidParts.prefix}
          </Text>
          <Text style={[styles.priceEmphasis, { color: palette.quoteBidEmphasis }]}>
            {bidParts.emphasis}
          </Text>
        </Text>
      </View>

      {/* Centered SPREAD pill */}
      <View
        style={[
          styles.spreadPill,
          {
            backgroundColor: palette.spreadPillBg,
            borderColor: palette.spreadPillBorder,
          },
        ]}
      >
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.spreadLabel, { color: palette.spreadPillText }]}
        >
          SPREAD
        </Text>
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.spreadValue, { color: palette.quotePriceText }]}
        >
          {spreadPts === null ? '—' : `${spreadPts} pts`}
        </Text>
      </View>

      {/* Right recessed ASK tile */}
      <View
        style={[
          styles.quoteTile,
          styles.rightTile,
          {
            backgroundColor: palette.tpSurfaceBg,
            borderColor: palette.tpSurfaceBorder,
          },
        ]}
      >
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.eyebrowText, styles.rightAligned, { color: palette.quoteAskEmphasis }]}
        >
          ASK
        </Text>
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.priceLine, styles.rightAligned]}
        >
          <Text style={[styles.pricePrefix, { color: palette.quoteAskEmphasis }]}>
            {askParts.prefix}
          </Text>
          <Text style={[styles.priceEmphasis, { color: palette.quoteAskEmphasis }]}>
            {askParts.emphasis}
          </Text>
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  deck: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    padding: 8,
    minHeight: 62,
  },
  quoteTile: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    justifyContent: 'center',
  },
  rightTile: {
    alignItems: 'flex-end',
  },
  eyebrowText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontFamily: FONT_FAMILY.mono,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
    flexShrink: 1,
  },
  priceLine: {
    marginTop: 2,
    flexShrink: 1,
    includeFontPadding: false,
  },
  pricePrefix: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  priceEmphasis: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.bold,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  rightAligned: {
    textAlign: 'right',
  },
  spreadPill: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 6,
    minHeight: 44,
    flexShrink: 0,
  },
  spreadLabel: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.semibold,
    fontFamily: FONT_FAMILY.mono,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  spreadValue: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontFamily: FONT_FAMILY.mono,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
});
