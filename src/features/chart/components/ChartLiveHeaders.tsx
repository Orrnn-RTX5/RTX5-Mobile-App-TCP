// =============================================================================
// FILE: ChartLiveHeaders.tsx
//
// Small live price pieces for the Chart screen headers. Each one is its own small component so
// that a price change (many times per second) only redraws this piece, not the whole Chart screen.
// Pieces, in order:
// - LivePriceHeader: one price (bid or ask) with a "Price" label and the daily change in percent.
// - LiveQuotePairHeader: the bid and ask prices next to each other, colored by the daily change.
//   The native Chart screen shows it in the header of its trade sheet.
// - LiveClock: the phone's current time with its time zone, updated every second.
// Bid = the sell price, ask = the buy price. The styles come from the parent screen.
// =============================================================================

// Imports: theme colors, React, text and layout views, translations and price formatters.
import { useTheme } from '../../../ui/theme/useTheme';
import React, { useEffect, useState } from 'react';
import { Text, View, type StyleProp, type TextStyle } from 'react-native';
import {
  type TradeVolumeBounds,
} from '../../../utils/tradeVolume';
import {
  type ChartTimeRange,
} from '../timeRangePresets';
import {
  type FooterLotPickerMode,
} from '../chartTradeInteractionUtils';
import { useTranslation } from '../../../i18n/useTranslation';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { formatBackendDailyChange } from '../../../utils/backendDailyChange';
import { isAndroidKeyboardGlidePaused } from '../../../ui/components/androidKeyboardGlideState';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { FONT_WEIGHT } from '../../../ui/theme/typography';



// Props shared by the two price headers: the parent's styles, the prices, which price to show (bid
// or ask) and the daily change in percent.
type PriceHeaderProps = {
  styles: Record<string, StyleProp<TextStyle>>;
  displayDecimals?: number;
  priceSource?: 'bid' | 'ask';
  bid?: number;
  ask?: number;
  changePct?: number;
};

/**
 * One live price with a "Price" label above it and the daily change below it. React.memo = skip
 * redrawing when the props did not change.
 */
export const LivePriceHeader = React.memo(({ styles, displayDecimals, priceSource, bid, ask, changePct }: PriceHeaderProps) => {
  const T = useTheme();
  const { t } = useTranslation();
  const priceLabel = t('Price');

  // Use the ask price when the user chose "ask" as the chart price source, otherwise the bid. Only
  // a real positive number counts as a price.
  const selectedQuote =
    priceSource === 'ask'
      ? (typeof ask === 'number' && Number.isFinite(ask) && ask > 0 ? ask : null)
      : (typeof bid === 'number' && Number.isFinite(bid) && bid > 0 ? bid : null);

  const currentPrice = selectedQuote;

  // No price yet (still loading or market data missing): show "---".
  if (currentPrice === null) {
    return (
      <View style={styles.priceSection}>
        <Text style={[styles.livePriceText, { fontWeight: FONT_WEIGHT.uiSemibold, opacity: 0.9 }]}>---</Text>
      </View>
    );
  }

  // Green when the price is up today, red when down, gray when the change is unknown.
  const hasDailyChange = typeof changePct === 'number' && Number.isFinite(changePct);
  const isUp = typeof changePct === 'number' && changePct >= 0;

  return (
    // Small "PRICE" label, the big price, then the daily change in percent.
    <View style={styles.priceSection}>
      <Text style={[styles.symbolText, { textTransform: 'uppercase', letterSpacing: 1.2, marginBottom: -1, opacity: 0.9 }]}>
        {priceLabel}
      </Text>

      {/* The big price on one line; the text shrinks to fit. */}
      <Text style={styles.livePriceText} numberOfLines={1} adjustsFontSizeToFit>
        {formatBackendPrice(currentPrice, '--', displayDecimals)}
      </Text>

      {/* The daily change in percent, in the up / down color. */}
      <Text
        style={[styles.priceChangeText, { color: hasDailyChange ? (isUp ? T.trading.profit : '#F23645') : T.textMuted }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {formatBackendDailyChange(changePct)}
      </Text>
    </View>
  );
});

/**
 * The bid and ask prices side by side. Both are green when the price is up today and red when
 * down.
 */
export const LiveQuotePairHeader = React.memo(({ bid, ask, changePct, styles, displayDecimals }: PriceHeaderProps) => {
  const T = useTheme();

  // Color from the daily change; gray when the change is unknown.
  const tone = typeof changePct === 'number' && Number.isFinite(changePct)
    ? (changePct >= 0 ? T.trading.profit : '#F23645')
    : T.textMuted;

  // Only real positive numbers count as prices.
  const hasBid = typeof bid === 'number' && Number.isFinite(bid) && bid > 0;
  const hasAsk = typeof ask === 'number' && Number.isFinite(ask) && ask > 0;

  return (
    <View style={styles.quoteSection}>
      <View style={styles.quoteRow}>
        {/* Bid price, or a gray "---" when there is none. The text shrinks to fit. */}
        <Text
          style={[styles.quoteValueText, !hasBid && styles.quoteValuePlaceholder, hasBid && { color: tone }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {hasBid ? formatBackendPrice(bid, '---', displayDecimals) : '---'}
        </Text>

        {/* Ask price, or a gray "---" when there is none. */}
        <Text
          style={[styles.quoteValueText, !hasAsk && styles.quoteValuePlaceholder, hasAsk && { color: tone }]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {hasAsk ? formatBackendPrice(ask, '---', displayDecimals) : '---'}
        </Text>
      </View>
    </View>
  );
});

/**
 * The phone's current time with its time zone, for example 14:05:09 (UTC+5:30). It stops ticking
 * when not active.
 */
export const LiveClock = React.memo(({ styles, active = true }: { styles: Record<string, StyleProp<TextStyle>>; active?: boolean }) => {
  const appForeground = useAppForeground();
  const clockActive = active && appForeground;

  // The time text on screen. useState = a value the screen remembers; changing it redraws the
  // screen.
  const [timeStr, setTimeStr] = useState('');

  // Start a one-second timer while active and foregrounded; stop it when hidden or backgrounded.
  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up.
  useEffect(() => {
    // The screen is hidden or app is in the background: do not tick.
    if (!clockActive) {
      return;
    }

    // Builds the time text: hours, minutes, seconds with two digits each.
    const updateClock = () => {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const ss = String(now.getSeconds()).padStart(2, '0');

      // Build the time zone part. The phone gives the offset with the opposite sign (minutes to
      // add to reach UTC), so a positive number means "UTC minus".
      const offsetMinutes = now.getTimezoneOffset();
      const offsetHoursAbs = Math.floor(Math.abs(offsetMinutes) / 60);
      const offsetMinsAbs = Math.abs(offsetMinutes) % 60;
      const sign = offsetMinutes > 0 ? '-' : '+';

      // Edge case: exactly UTC is just UTC
      const offsetStr = offsetMinutes === 0 ? 'UTC' : `UTC${sign}${offsetHoursAbs}:${String(offsetMinsAbs).padStart(2, '0')}`;

      setTimeStr(`${hh}:${mm}:${ss} (${offsetStr})`);
    };

    // Show the time at once, then update it every second (skipping active Android keyboard glides).
    updateClock();
    const interval = setInterval(() => {
      if (isAndroidKeyboardGlidePaused()) return;
      updateClock();
    }, 1000);

    return () => clearInterval(interval);
  }, [clockActive]);

  // The clock text, moved a little to the left to line up with the header.
  return (
    <Text style={[styles.tvRangeAutoText, { transform: [{ translateX: -20 }] }]} numberOfLines={1} adjustsFontSizeToFit>
      {timeStr}
    </Text>
  );
});
