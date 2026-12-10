// Live bid and ask quote strip for the modify position sheet.
// It subscribes to the live quote itself so ticks never redraw the parent.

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
  // Read the newest quote snapshot on the same 80ms cadence as the chart and SL/TP cards.
  const snapshot = useLiveQuoteSnapshot(symbol, active, 80);

  // Fall back to the opening price until the first live tick arrives.
  const liveBid = snapshot?.bid;
  const liveAsk = snapshot?.ask;
  const bid = typeof liveBid === 'number' && liveBid > 0 ? liveBid : openPrice;
  const ask = typeof liveAsk === 'number' && liveAsk > 0 ? liveAsk : openPrice;

  // Split each price so its last digits can be shown larger.
  const bidParts = splitQuotePriceParts(bid, digits);
  const askParts = splitQuotePriceParts(ask, digits);

  // Work out the spread in points for the centre pill.
  const spreadPts = computeSpreadPoints(bid, ask, digits);

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: palette.quoteCardBg, borderColor: palette.quoteCardBorder },
      ]}
    >
      {/* Sell side: the bid price with emphasised trailing digits. */}
      <View style={styles.sideCell}>
        <Text
          style={[
            styles.tagText,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.semibold,
              fontFamily: FONT_FAMILY.mono,
              color: palette.quoteBidEmphasis,
            },
          ]}
        >
          SELL / BID
        </Text>
        <Text style={styles.priceRow} numberOfLines={1}>
          <Text
            style={{
              fontSize: FONT_SIZE.md,
              fontWeight: FONT_WEIGHT.medium,
              fontFamily: FONT_FAMILY.mono,
              fontVariant: TABULAR_NUMS,
              color: palette.quotePriceText,
              includeFontPadding: false,
            }}
          >
            {bidParts.prefix}
          </Text>
          <Text
            style={{
              fontSize: FONT_SIZE.heading,
              fontWeight: FONT_WEIGHT.bold,
              fontFamily: FONT_FAMILY.mono,
              fontVariant: TABULAR_NUMS,
              color: palette.quoteBidEmphasis,
              includeFontPadding: false,
            }}
          >
            {bidParts.emphasis}
          </Text>
        </Text>
      </View>

      {/* Centre pill showing the current spread. */}
      <View
        style={[
          styles.spreadPill,
          { backgroundColor: palette.spreadPillBg, borderColor: palette.spreadPillBorder },
        ]}
      >
        <Text
          style={[
            styles.numericText,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.medium,
              fontFamily: FONT_FAMILY.mono,
              color: palette.spreadPillText,
            },
          ]}
        >
          {spreadPts === null ? 'Spread — pts' : `Spread ${spreadPts} pts`}
        </Text>
      </View>

      {/* Buy side: the ask price with emphasised trailing digits. */}
      <View style={[styles.sideCell, styles.rightCell]}>
        <Text
          style={[
            styles.tagText,
            styles.rightAligned,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.semibold,
              fontFamily: FONT_FAMILY.mono,
              color: palette.quoteAskEmphasis,
            },
          ]}
        >
          BUY / ASK
        </Text>
        <Text style={[styles.priceRow, styles.rightAligned]} numberOfLines={1}>
          <Text
            style={{
              fontSize: FONT_SIZE.md,
              fontWeight: FONT_WEIGHT.medium,
              fontFamily: FONT_FAMILY.mono,
              fontVariant: TABULAR_NUMS,
              color: palette.quotePriceText,
              includeFontPadding: false,
            }}
          >
            {askParts.prefix}
          </Text>
          <Text
            style={{
              fontSize: FONT_SIZE.heading,
              fontWeight: FONT_WEIGHT.bold,
              fontFamily: FONT_FAMILY.mono,
              fontVariant: TABULAR_NUMS,
              color: palette.quoteAskEmphasis,
              includeFontPadding: false,
            }}
          >
            {askParts.emphasis}
          </Text>
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 58,
  },
  sideCell: {
    flex: 1,
    justifyContent: 'center',
  },
  rightCell: {
    alignItems: 'flex-end',
  },
  tagText: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  priceRow: {
    marginTop: 2,
    includeFontPadding: false,
  },
  rightAligned: {
    textAlign: 'right',
  },
  numericText: {
    fontVariant: TABULAR_NUMS,
    textAlign: 'center',
    includeFontPadding: false,
  },
  spreadPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
