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

  // A pure white card background means Light mode: lift the strip with a
  // whisper of shadow so it separates cleanly from the sheet surface.
  const isLightQuoteCard = palette.quoteCardBg === '#FFFFFF';

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: palette.quoteCardBg, borderColor: palette.quoteCardBorder },
        isLightQuoteCard && styles.containerLightShadow,
      ]}
    >
      {/* Sell side: bid accent bar, dot + label, and the bid price with emphasised trailing digits. */}
      <View style={styles.sideCell}>
        <View style={styles.sideRow}>
          <View style={[styles.accentBar, { backgroundColor: palette.quoteBidEmphasis }]} />
          <View style={styles.sideTextCol}>
            <View style={styles.labelRow}>
              <View style={[styles.labelDot, { backgroundColor: palette.quoteBidEmphasis }]} />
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
            </View>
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
        </View>
      </View>

      {/* Centre pill: muted SPREAD caption beside the crisp points value. */}
      <View
        style={[
          styles.spreadPill,
          { backgroundColor: palette.spreadPillBg, borderColor: palette.spreadPillBorder },
        ]}
      >
        <Text
          style={[
            styles.spreadLabel,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.medium,
              fontFamily: FONT_FAMILY.mono,
              color: palette.spreadPillText,
            },
          ]}
        >
          SPREAD
        </Text>
        <Text
          style={[
            styles.numericText,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.semibold,
              fontFamily: FONT_FAMILY.mono,
              color: palette.quotePriceText,
            },
          ]}
        >
          {spreadPts === null ? '—' : `${spreadPts} pts`}
        </Text>
      </View>

      {/* Buy side: ask price with emphasised trailing digits, dot + label, and ask accent bar. */}
      <View style={[styles.sideCell, styles.rightCell]}>
        <View style={styles.sideRow}>
          <View style={[styles.sideTextCol, styles.rightTextCol]}>
            <View style={[styles.labelRow, styles.labelRowRight]}>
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
              <View style={[styles.labelDot, { backgroundColor: palette.quoteAskEmphasis }]} />
            </View>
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
          <View style={[styles.accentBar, { backgroundColor: palette.quoteAskEmphasis }]} />
        </View>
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
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 58,
    // Flat by default so Dark mode never draws a shadow halo.
    elevation: 0,
  },
  // Whisper-soft lift for a white Light-mode card only; 1dp keeps Android clean.
  containerLightShadow: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 1,
  },
  sideCell: {
    flex: 1,
    justifyContent: 'center',
    minWidth: 0,
  },
  rightCell: {
    alignItems: 'flex-end',
  },
  // Accent bar + text column laid out side by side on each quote side.
  sideRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
  },
  // Crisp 2.5px vertical accent bar marking the Sell/Bid and Buy/Ask edges.
  accentBar: {
    width: 2.5,
    borderRadius: 1.25,
    marginVertical: 2,
  },
  sideTextCol: {
    flexShrink: 1,
    justifyContent: 'center',
  },
  rightTextCol: {
    alignItems: 'flex-end',
  },
  // Soft glowing-status dot sitting beside each side label.
  labelDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  labelRowRight: {
    justifyContent: 'flex-end',
  },
  tagText: {
    textTransform: 'uppercase',
    letterSpacing: 0.7,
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
    includeFontPadding: false,
  },
  spreadLabel: {
    letterSpacing: 0.7,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  spreadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginHorizontal: 8,
  },
});
