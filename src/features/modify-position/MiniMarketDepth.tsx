// Compact market depth ladder for the modify position sheet.
// It subscribes to the live quote itself so ticks never redraw the parent.

import React, { memo, useMemo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import { FastPressable } from '../../ui/components/FastPressable';
import {
  FONT_FAMILY,
  FONT_SIZE,
  FONT_WEIGHT,
  TABULAR_NUMS,
} from '../../ui/theme/typography';
import type { ModifyPositionPalette } from './theme';
import type { DomLevel } from './types';
import { buildDomLadder } from './utils/protectionMath';

export interface MiniMarketDepthProps {
  symbol: string;
  openPrice: number;
  digits: number | null;
  contractSize: number | null;
  active: boolean;
  palette: ModifyPositionPalette;
  onTradeButtonPress: () => void;
  compact?: boolean;
  borderless?: boolean;
}

export const MiniMarketDepth = memo(function MiniMarketDepth({
  symbol,
  openPrice,
  digits,
  contractSize,
  active,
  palette,
  onTradeButtonPress,
  compact = false,
  borderless = false,
}: MiniMarketDepthProps) {
  // Throttle quote commits to 80ms (~12.5 Hz) to match LiveQuoteStrip.
  const snapshot = useLiveQuoteSnapshot(symbol, active, 80);

  // Fall back to the opening price until the first live tick arrives.
  const liveBid = snapshot?.bid;
  const liveAsk = snapshot?.ask;
  const bid = typeof liveBid === 'number' && liveBid > 0 ? liveBid : openPrice;
  const ask = typeof liveAsk === 'number' && liveAsk > 0 ? liveAsk : openPrice;

  // Build the four ask and four bid ladder levels around the live quote.
  const ladder = useMemo(
    () =>
      buildDomLadder({
        bid,
        ask,
        digits,
        levelsCount: 4,
        contractSize,
      }),
    [bid, ask, digits, contractSize],
  );
  const { asks, bids, spreadPoints } = ladder;

  const numericSize = compact ? FONT_SIZE.micro : FONT_SIZE.xs;

  // Renders one ladder row with its volume bar, price, and trade button.
  const renderRow = (level: DomLevel | null, side: 'ask' | 'bid') => {
    const isAsk = side === 'ask';
    const rowBg = level?.isBest
      ? (isAsk ? palette.domAskBestBg : palette.domBidBestBg)
      : (isAsk ? palette.domAskRowBg : palette.domBidRowBg);
    const priceColor = isAsk ? palette.domAskText : palette.domBidText;
    const barColor = isAsk ? palette.domAskBar : palette.domBidBar;
    const btnBorder = isAsk ? palette.domAskBtnBorder : palette.domBidBtnBorder;
    const intensity = level ? Math.min(1, Math.max(0, level.intensity)) : 0;

    return (
      <View
        key={`${side}-${level?.price ?? 'empty'}`}
        style={[styles.row, { backgroundColor: rowBg, borderTopColor: palette.domBorder }]}
      >
        {/* Volume cell with its intensity bar anchored to the left. */}
        <View style={styles.volumeCell}>
          <View
            style={[
              styles.intensityBar,
              { width: `${intensity * 100}%`, backgroundColor: barColor },
            ]}
          />
          <Text
            style={[
              styles.numericText,
              {
                fontSize: numericSize,
                fontWeight: FONT_WEIGHT.medium,
                fontFamily: FONT_FAMILY.mono,
                color: palette.domVolText,
              },
            ]}
            numberOfLines={1}
          >
            {level ? level.formattedVolume : '—'}
          </Text>
        </View>

        {/* Price cell in the side colour. */}
        <Text
          style={[
            styles.numericText,
            styles.priceCell,
            {
              fontSize: numericSize,
              fontWeight: level?.isBest ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
              fontFamily: FONT_FAMILY.mono,
              color: priceColor,
            },
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit={Platform.OS === 'ios'}
          minimumFontScale={0.82}
        >
          {level ? level.formattedPrice : '—'}
        </Text>

        {/* Trade button for this row. */}
        <View style={styles.tradeCell}>
          <FastPressable
            onPress={onTradeButtonPress}
            accessibilityRole="button"
            accessibilityLabel={isAsk ? 'Trade at ask' : 'Trade at bid'}
            style={[
              styles.tradeButton,
              { borderColor: btnBorder, backgroundColor: palette.domBtnBg },
            ]}
          >
            <Text
              style={[
                styles.tradeButtonText,
                {
                  fontSize: FONT_SIZE.nano,
                  fontWeight: FONT_WEIGHT.semibold,
                  fontFamily: FONT_FAMILY.mono,
                  color: priceColor,
                },
              ]}
            >
              {isAsk ? '▼' : '▲'}
            </Text>
          </FastPressable>
        </View>
      </View>
    );
  };

  const askRows: (DomLevel | null)[] = asks.length > 0
    ? asks
    : [null, null, null, null];
  const bidRows: (DomLevel | null)[] = bids.length > 0
    ? bids
    : [null, null, null, null];

  return (
    <View
      style={[
        styles.container,
        borderless ? { borderWidth: 0, borderRadius: 0 } : null,
        { backgroundColor: palette.domBg, borderColor: palette.domBorder },
      ]}
    >
      {/* Column headings for volume, price, and the trade button. */}
      <View style={[styles.headerRow, { backgroundColor: palette.domHeaderBg }]}>
        <Text
          style={[
            styles.headerCell,
            styles.volumeCell,
            styles.headerRightText,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.semibold,
              fontFamily: FONT_FAMILY.mono,
              color: palette.domHeaderText,
            },
          ]}
        >
          Volume
        </Text>
        <Text
          style={[
            styles.headerCell,
            styles.priceCell,
            styles.headerRightText,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.semibold,
              fontFamily: FONT_FAMILY.mono,
              color: palette.domHeaderText,
            },
          ]}
        >
          Price
        </Text>
        <Text
          style={[
            styles.headerCell,
            styles.tradeCell,
            styles.headerRightText,
            {
              fontSize: FONT_SIZE.micro,
              fontWeight: FONT_WEIGHT.semibold,
              fontFamily: FONT_FAMILY.mono,
              color: palette.domHeaderText,
            },
          ]}
        >
          Trade
        </Text>
      </View>

      {/* Ask levels, ending with the best ask above the spread. */}
      {askRows.map((level, index) => (
        <React.Fragment key={`ask-${index}`}>
          {renderRow(level, 'ask')}
        </React.Fragment>
      ))}

      {/* Centre bar showing the current spread in points. */}
      <View
        style={[
          styles.spreadBar,
          {
            backgroundColor: palette.domSpreadBg,
            borderTopColor: palette.domSpreadBorder,
            borderBottomColor: palette.domSpreadBorder,
          },
        ]}
      >
        <Text
          style={[
            styles.numericText,
            {
              fontSize: compact ? FONT_SIZE.micro : FONT_SIZE.xs,
              fontWeight: FONT_WEIGHT.medium,
              fontFamily: FONT_FAMILY.mono,
              color: palette.domSpreadText,
            },
          ]}
        >
          {spreadPoints === null ? 'Spread —' : `Spread ${spreadPoints}`}
        </Text>
      </View>

      {/* Bid levels, starting with the best bid below the spread. */}
      {bidRows.map((level, index) => (
        <React.Fragment key={`bid-${index}`}>
          {renderRow(level, 'bid')}
        </React.Fragment>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  headerCell: {
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  headerRightText: {
    textAlign: 'right',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  volumeCell: {
    flex: 0.95,
    paddingRight: 4,
    alignItems: 'flex-end',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
    minHeight: 16,
  },
  intensityBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 2,
  },
  priceCell: {
    flex: 1.3,
    textAlign: 'right',
  },
  tradeCell: {
    width: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  numericText: {
    fontVariant: TABULAR_NUMS,
    textAlign: 'right',
  },
  spreadBar: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 5,
    borderTopWidth: 1,
    borderBottomWidth: 1,
  },
  tradeButton: {
    width: 34,
    minHeight: 22,
    paddingVertical: 2,
    borderWidth: 1,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tradeButtonText: {
    fontVariant: TABULAR_NUMS,
    textAlign: 'center',
  },
});
