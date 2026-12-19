// Plain full-bleed live Bid / Ask execution quote band for the
// Modify Position screen. Subscribes directly to the symbol's live quote stream
// so high-frequency market ticks never trigger parent form re-renders.

import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  TABULAR_NUMS,
} from '../../ui/theme/typography';
import type { ModifyPositionPalette } from './theme';
import { splitQuotePriceParts } from './utils/protectionMath';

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

  return (
    <View style={styles.band}>
      {/* Left BID column */}
      <View style={styles.quoteCol}>
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.eyebrowText, { color: palette.metaText }]}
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

      {/* Right ASK column */}
      <View style={[styles.quoteCol, styles.rightCol]}>
        <Text
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[
            styles.eyebrowText,
            styles.rightAligned,
            { color: palette.metaText },
          ]}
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
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 48,
    backgroundColor: 'transparent',
    paddingTop: 12,
    paddingBottom: 10,
    paddingHorizontal: 16,
  },
  quoteCol: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  rightCol: {
    alignItems: 'flex-end',
  },
  eyebrowText: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.9,
    textTransform: 'uppercase',
    includeFontPadding: false,
    flexShrink: 1,
  },
  priceLine: {
    marginTop: 3,
    flexShrink: 1,
    includeFontPadding: false,
  },
  pricePrefix: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  priceEmphasis: {
    fontSize: FONT_SIZE.hero,
    fontWeight: FONT_WEIGHT.bold,
    letterSpacing: -0.4,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  rightAligned: {
    textAlign: 'right',
  },
});
