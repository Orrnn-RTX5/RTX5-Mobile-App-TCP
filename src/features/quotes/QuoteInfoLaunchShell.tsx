// =============================================================================
// FILE: QuoteInfoLaunchShell.tsx
//
// What this file does:
// A light, fast-to-draw copy of the Properties (Quote Details) and Market Statistics screens. It
// is shown for a moment while the real, heavier screen is built behind it, so the tap feels
// instant.
//
// What the user sees: a top bar with a back arrow and the title, then (only while active) a card
// with the symbol, its full name and an Open/Closed chip, the SELL/BUY (or BID/ASK) prices, a
// strip with Change / Points / Spread, and a small table with the day's high, low and open price.
//
// Trading words: bid = sell price, ask = buy price, spread = gap between them, points = price
// steps of the smallest decimal, change = the day's change in percent.
//
// Used by: QuoteInfoLaunchHost (the instant cover at the app root), and the Symbol Details and
// Market Statistics screens (shown until their real body is ready).
// =============================================================================

// Imports: icons, React, React Native parts, safe-area insets (space for the phone's status
// bar/notch), symbol cleaning, translation, the fast button, theme colors, price formatters, the
// live price hook and the instrument name table.
import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useMemo, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { normalizeSymbol } from '../../domain/symbols';
import { useTranslation } from '../../i18n/useTranslation';
import { FastPressable } from '../../ui/components/FastPressable';
import { GDark, GLight } from '../../ui/theme/glass';
import { type ThemeColors } from '../../ui/theme/useTheme';
import { useActiveOrDeferredThemeMode } from '../../state/themeMode';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBackendDailyChange } from '../../utils/backendDailyChange';
import type { QuoteInfoLaunchDestination } from './quoteInfoLaunchController';
import {
  hasDisplayableLiveQuotePrice,
  type LiveQuoteSnapshot,
} from './liveQuoteSnapshot';
import { getMeta } from './SymbolDetailsScreen/instrumentMeta';
import { useLiveQuoteSnapshot } from './useLiveQuotes';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Props of the shell:
// - active: when true the shell shows live prices and its full body; when false only the top bar
//   is drawn.
// - backLatencyLabel: the name of the Back tap in the speed measurements.
// - destination: Properties or Market Statistics.
// - onBack: what Back does.
// - symbol: the symbol to show.
type QuoteInfoLaunchShellProps = Readonly<{
  /** When true, live tick updates repaint the shell. Off when hidden. */
  active?: boolean;
  backLatencyLabel?: string;
  destination: QuoteInfoLaunchDestination;
  onBack: () => void;
  symbol: string;
}>;

// A real number, or undefined for missing / NaN / Infinity.
const finiteOrUndefined = (value: number | undefined | null): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

// Price text, or "--" when missing.
const formatPriceOrDash = (value: number | undefined) => formatBackendPrice(value);

// Percent change text such as "+0.25%", or "--".
const formatPctOrDash = (value: number | undefined) => formatBackendDailyChange(value);

// Points as a whole number with a + sign when not negative (for example "+12"), or "--".
const formatPointsOrDash = (value: number | undefined) => {
  if (value === undefined) return '--';
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(0)}`;
};

// All the ready-to-show texts for the shell, plus the change number and whether it is up.
type LaunchQuoteReadout = Readonly<{
  askText: string;
  bidText: string;
  changePct: number | undefined;
  changeText: string;
  highText: string;
  isUp: boolean;
  lowText: string;
  openText: string;
  pointsText: string;
  spreadText: string;
}>;

// Turns a live price snapshot into the texts the shell shows. Missing values become "--".
function buildLaunchQuoteReadout(quote: LiveQuoteSnapshot | undefined): LaunchQuoteReadout {
  // Bid and ask are only shown when both are present.
  const displayable = hasDisplayableLiveQuotePrice(quote);

  // How many decimals the price has (0 to 8, 5 when unknown).
  const digits = Math.max(0, Math.min(8, Math.floor(quote?.digits ?? 5)));
  const bid = displayable ? finiteOrUndefined(quote?.bid) : undefined;
  const ask = displayable ? finiteOrUndefined(quote?.ask) : undefined;

  // The day's high and low.
  const high = finiteOrUndefined(quote?.high);
  const low = finiteOrUndefined(quote?.low);

  // The open price; if missing, the last close; if that is missing too, the current bid.
  const open = finiteOrUndefined(quote?.open) ?? finiteOrUndefined(quote?.close) ?? bid;

  // The day's change in percent and the spread, as sent by the server.
  const changePct = finiteOrUndefined(quote?.changePct);
  const spread = finiteOrUndefined(quote?.spread);

  // The size of one point: the smallest price step (for example 0.00001 with 5 decimals).
  const pip = 1 / Math.pow(10, digits);

  // How many points the bid has moved since the open.
  const points = bid !== undefined && open !== undefined && pip > 0
    ? (bid - open) / pip
    : undefined;

  // Build the texts. "Up" counts a missing change as up. The spread shows at most 2 decimals with
  // no extra zeros.
  return {
    askText: formatPriceOrDash(ask),
    bidText: formatPriceOrDash(bid),
    changePct,
    changeText: formatPctOrDash(changePct),
    highText: formatPriceOrDash(high),
    isUp: (changePct ?? 0) >= 0,
    lowText: formatPriceOrDash(low),
    openText: formatPriceOrDash(open),
    pointsText: formatPointsOrDash(points),
    spreadText: spread === undefined
      ? '--'
      : parseFloat(Number(spread).toFixed(2)).toString(),
  };
}

// The shell component. memo = skip redrawing when the props did not change.
/**
 * New-Order-weight launch shell for Properties and Market Statistics.
 * Always cheap to paint: header + bid/ask + three metrics + a short row card.
 * Full interactive screens mount only on the real routes behind this cover.
 */
export const QuoteInfoLaunchShell = memo(function QuoteInfoLaunchShell({
  active = false,
  backLatencyLabel = 'quoteInfo.shell.back',
  destination,
  onBack,
  symbol,
}: QuoteInfoLaunchShellProps) {
  // Clean the symbol (EURUSD when empty) and remove any "/" for display.
  const normalizedSymbol = normalizeSymbol(symbol || 'EURUSD');
  const displaySymbol = normalizedSymbol.replace(/\//g, '');

  // Space taken by the status bar / notch at the top.
  const insets = useSafeAreaInsets();

  // Dark or light theme. A hidden shell follows theme changes a little later (240 ms), so
  // switching theme stays fast.
  const shellThemeMode = useActiveOrDeferredThemeMode(active, 240);
  const isDark = shellThemeMode === 'dark';

  // Pick the theme colors, the translation function and the styles for that theme. useMemo =
  // remembers a value until its inputs change.
  const T = isDark ? GDark : GLight;
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // The live price for the symbol. It only updates while active, so a hidden shell does not redraw
  // on every tick.
  const liveQuote = useLiveQuoteSnapshot(normalizedSymbol, active);

  // The display texts, rebuilt only when the price changes.
  const readout = useMemo(() => buildLaunchQuoteReadout(liveQuote), [liveQuote]);

  // Title & structure depend on which of the 3 dedicated quote info screens is opening.
  const isDetails = destination === 'details';
  const isProperties = destination === 'properties';
  const title = isDetails
    ? t('Quote Details')
    : isProperties
      ? t('Properties')
      : t('Market Statistics');

  // The full name and descriptor of the instrument from the local name table.
  const localMeta = useMemo(() => getMeta(normalizedSymbol), [normalizedSymbol]);
  const instrumentName = localMeta.name;
  const propertiesDescriptor = useMemo(
    () => [localMeta.category, localMeta.sector].filter(Boolean).map((part) => t(part)).join(' · '),
    [localMeta.category, localMeta.sector, t],
  );

  // Color for the change numbers: grey when unknown, green when up, red when down.
  const changeAccent = readout.changePct === undefined
    ? T.textSub
    : readout.isUp
      ? T.up
      : T.down;

  // The market counts as open unless the quote says trading is not allowed. Green chip for open,
  // red for closed.
  const marketOpen = liveQuote?.tradeAllowed !== false;
  const marketStatusColor = marketOpen ? T.up : T.down;

  return (
    // Whole shell screen.
    <View
      style={styles.root}
      testID={'quote-info-launch-shell-' + destination}
    >
      {/* Top bar, pushed below the status bar: back arrow, centered title, and an empty box on the
          right that keeps the title centered. */}
      <View
        style={[
          styles.header,
          { paddingTop: insets.top },
          Platform.OS === 'ios' && {
            paddingLeft: 10 + insets.left,
            paddingRight: 10 + insets.right,
          },
        ]}
      >
        {/* Back button. It reacts on touch-down (not on release) for speed, with a large touch area
            around the icon. */}
        <FastPressable
          onPress={onBack}
          activateOnPressIn
          latencyLabel={backLatencyLabel}
          latencyBudgetMs={50}
          unstable_pressDelay={0}
          hitSlop={{ top: 24, bottom: 24, left: 24, right: 24 }}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          {/* Back arrow icon (Apple HIG chevron on iOS for all 3 screens, standard arrow on Android). */}
          <Ionicons
            name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
            size={Platform.OS === 'ios' ? 24 : 24}
            color={T.text}
          />
        </FastPressable>

        {/* Screen title on one line. */}
        <Text
          style={[
            styles.headerTitle,
            Platform.OS === 'ios' && styles.headerTitleIosProperties,
          ]}
          numberOfLines={1}
        >
          {title}
        </Text>

        {/* Empty box that balances the back button. */}
        <View style={styles.headerSpacer} />
      </View>

      {/* The body is only drawn while the shell is active; a hidden shell keeps just the top bar. */}
      {active ? (
        <View style={styles.body}>
        <View
          style={
            Platform.OS === 'ios'
              ? {
                  paddingLeft: insets.left,
                  paddingRight: insets.right,
                  paddingBottom: Math.max(16, insets.bottom),
                }
              : undefined
          }
        >
        {isProperties ? (
          <>
            {/* Editorial Properties masthead matching SymbolPropertiesScreen frame-for-frame */}
            <View style={styles.propertiesMasthead}>
              <Text style={styles.propertiesSymbol} numberOfLines={1}>{displaySymbol}</Text>
              <Text style={styles.propertiesName} numberOfLines={1}>{instrumentName}</Text>
              {propertiesDescriptor ? (
                <Text style={styles.propertiesDescriptor} numberOfLines={1}>{propertiesDescriptor}</Text>
              ) : null}
            </View>

            {/* Lightweight 2x2 KPI preview card matching ExecutiveKpiGrid geometry */}
            <View style={styles.propertiesCard}>
              <View style={styles.propertiesKpiRow}>
                <View style={styles.propertiesKpiCell}>
                  <Text style={styles.propertiesKpiLabel}>{t('Contract Size')}</Text>
                  <View style={[styles.propertiesSkeleton, { width: '68%' }]} />
                </View>
                <View style={[styles.propertiesKpiCell, styles.propertiesKpiCellRight]}>
                  <Text style={styles.propertiesKpiLabel}>{t('Volume Range')}</Text>
                  <View style={[styles.propertiesSkeleton, { width: '62%' }]} />
                </View>
              </View>
              <View style={[styles.propertiesKpiRow, styles.propertiesKpiRowBottom]}>
                <View style={styles.propertiesKpiCell}>
                  <Text style={styles.propertiesKpiLabel}>{t('Spread')}</Text>
                  <Text style={styles.propertiesKpiVal} numberOfLines={1}>{readout.spreadText}</Text>
                </View>
                <View style={[styles.propertiesKpiCell, styles.propertiesKpiCellRight]}>
                  <Text style={styles.propertiesKpiLabel}>{t('Swap L / S')}</Text>
                  <View style={[styles.propertiesSkeleton, { width: '58%' }]} />
                </View>
              </View>
            </View>

            <LaunchSection title={t('Contract & Pricing')} styles={styles}>
              <LaunchRow label={t('Symbol')} value={displaySymbol} styles={styles} />
              <LaunchRow label={t('Spread')} value={readout.spreadText} styles={styles} last />
            </LaunchSection>
          </>
        ) : (
          <>
        {/* Main card for Quote Details & Market Statistics. */}
        <View style={styles.hero}>
          {/* Symbol row: icon, symbol & full name, and status. */}
          <View style={styles.instrumentRow}>
            <View style={styles.symbolMark}>
              <Ionicons
                name={isDetails ? 'flash-outline' : 'stats-chart-outline'}
                size={20}
                color={T.trading.buy.primary}
              />
            </View>

            <View style={styles.instrumentCopy}>
              <Text style={styles.symbol}>{displaySymbol}</Text>
              <Text style={styles.instrumentName} numberOfLines={1}>{instrumentName}</Text>
            </View>

            <View style={[styles.marketChip, { borderColor: marketStatusColor }]}>
              <View style={[styles.marketDot, { backgroundColor: marketStatusColor }]} />
              <Text style={[styles.marketChipText, { color: marketStatusColor }]}>
                {marketOpen ? t('Live') : t('Closed')}
              </Text>
            </View>
          </View>

          {/* Price band for Quote Details (SELL/BUY) and Market Statistics (BID/ASK). */}
          <View style={styles.quoteBand}>
            <View style={styles.quoteSide}>
              <Text style={[styles.quoteLabel, { color: T.down }]}>
                {isDetails ? t('SELL') : t('BID')}
              </Text>
              <Text style={styles.quoteValue} numberOfLines={1} adjustsFontSizeToFit>{readout.bidText}</Text>
            </View>

            <View style={styles.quoteDivider} />

            <View style={styles.quoteSide}>
              <Text style={[styles.quoteLabel, { color: T.up }]}>
                {isDetails ? t('BUY') : t('ASK')}
              </Text>
              <Text style={styles.quoteValue} numberOfLines={1} adjustsFontSizeToFit>{readout.askText}</Text>
            </View>
          </View>
        </View>

        {/* Preview strip for Market Statistics & Quote Details. */}
        <View style={styles.changeStrip}>
          <LaunchMetric
            label={t('Net Change')}
            value={readout.changeText}
            valueColor={changeAccent}
            styles={styles}
          />
          <LaunchMetric
            label={t('Points')}
            value={readout.pointsText}
            valueColor={changeAccent}
            styles={styles}
          />
          <LaunchMetric label={t('Spread')} value={readout.spreadText} styles={styles} />
        </View>

        {/* Destination-matched preview table. */}
        {isDetails ? (
          <LaunchSection title={t('More Information')} styles={styles}>
            <LaunchRow label={t('Market Statistics')} value="›" styles={styles} />
            <LaunchRow label={t('Properties')} value="›" styles={styles} last />
          </LaunchSection>
        ) : (
          <LaunchSection title={t('Session Prices')} styles={styles}>
            <LaunchRow label={t('Bid High')} value={readout.highText} styles={styles} />
            <LaunchRow label={t('Bid Low')} value={readout.lowText} styles={styles} />
            <LaunchRow label={t('Open Price')} value={readout.openText} styles={styles} last />
          </LaunchSection>
        )}
          </>
        )}
        </View>
        </View>
      ) : null}
    </View>
  );
});

// The type of the style set, used by the small parts below.
type LaunchStyles = ReturnType<typeof makeStyles>;

// A titled card that holds rows.
function LaunchSection({
  children,
  styles,
  title,
}: {
  children: ReactNode;
  styles: LaunchStyles;
  title: string;
}) {
  return (
    // Small upper-case title above a bordered card that holds the rows.
    <View style={styles.sectionWrap}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

// One table row: label on the left, value on the right. The last row has no bottom line.
function LaunchRow({
  label,
  last = false,
  styles,
  value,
}: {
  label: string;
  last?: boolean;
  styles: LaunchStyles;
  value: string;
}) {
  return (
    // Label on the left, value on the right.
    <View style={[styles.row, last && styles.rowLast]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

// One number in the strip: small label above, value below in an optional color.
function LaunchMetric({
  label,
  styles,
  value,
  valueColor,
}: {
  label: string;
  styles: LaunchStyles;
  value: string;
  valueColor?: string;
}) {
  return (
    // Label above, value below. The value color is only changed when one is given.
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
    </View>
  );
}

// Builds all styles for one theme.
function createQuoteInfoShellStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // Back button box.
    backButton: {
      alignItems: 'flex-start',
      height: 44,
      justifyContent: 'center',
      width: 42,
    },

    // Padding around the body.
    body: {
      paddingBottom: 28,
      paddingHorizontal: 14,
      paddingTop: 12,
    },

    // The Change / Points / Spread strip: a rounded card with the three numbers in a row.
    changeStrip: {
      backgroundColor: T.glass1,
      borderColor: T.border,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: 'row',
      marginTop: 12,
      overflow: 'hidden',
    },

    // Top bar: borderless on iOS to match Quote Details, Market Statistics, and Properties.
    header: {
      alignItems: 'center',
      backgroundColor: isDark ? '#121212' : T.bg,
      borderBottomColor: T.border,
      borderBottomWidth: Platform.OS === 'ios' ? 0 : StyleSheet.hairlineWidth,
      flexDirection: 'row',
      minHeight: 44,
      paddingHorizontal: 10,
    },

    // Empty box as wide as the back button, so the title stays centered.
    headerSpacer: {
      width: 42,
    },

    // Centered title text.
    headerTitle: {
      color: T.text,
      flex: 1,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
    },

    // iOS Properties launch shell header title matching SymbolDetailsScreen iOS nav bar.
    headerTitleIosProperties: {
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: -0.3,
    },

    // The main card: rounded, bordered, with a soft shadow (stronger in dark mode).
    hero: {
      backgroundColor: T.glass1,
      borderColor: T.border,
      borderRadius: 20,
      borderWidth: 1,
      overflow: 'hidden',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: isDark ? 0.22 : 0.07,
      shadowRadius: 20,
    },

    // Symbol and name texts next to the icon.
    instrumentCopy: {
      flex: 1,
      marginLeft: 10,
    },

    // Grey full name under the symbol.
    instrumentName: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      marginTop: 2,
    },

    // The symbol row.
    instrumentRow: {
      alignItems: 'center',
      flexDirection: 'row',
      padding: 14,
    },

    // The Open/Closed pill with its dot and small upper-case text.
    marketChip: {
      alignItems: 'center',
      borderColor: T.border,
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 5,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },

    // Small bold upper-case Open/Closed text.
    marketChipText: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },

    // Small round dot in the chip.
    marketDot: {
      borderRadius: 3,
      height: 6,
      width: 6,
    },

    // One number in the strip, its label and its value.
    metric: {
      alignItems: 'center',
      borderRightColor: T.border,
      borderRightWidth: StyleSheet.hairlineWidth,
      flex: 1,
      paddingVertical: 12,
    },

    // Grey small upper-case label of a strip number.
    metricLabel: {
      color: T.textSub,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },

    // Bold value of a strip number.
    metricValue: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
      marginTop: 4,
    },

    // The price band below the symbol row, and the thin line between the two prices.
    quoteBand: {
      backgroundColor: T.glass2,
      borderTopColor: T.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
    },

    // Thin line between the two prices.
    quoteDivider: {
      backgroundColor: T.border,
      width: StyleSheet.hairlineWidth,
    },

    // SELL/BUY labels, each price half, and the big price text (digits of equal width so they do
    // not jump).
    quoteLabel: {
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.9,
    },

    // One price half, centered.
    quoteSide: {
      alignItems: 'center',
      flex: 1,
      paddingVertical: 12,
    },

    // Big bold price; tabular digits keep every digit the same width so the number does not jump.
    quoteValue: {
      color: T.text,
      fontSize: FONT_SIZE.hero,
      fontVariant: ['tabular-nums'],
      fontWeight: FONT_WEIGHT.bold,
      marginTop: 4,
    },

    // The whole shell fills the screen with the exact canvas background of the 3 quote info screens.
    root: {
      backgroundColor: isDark ? '#121212' : T.bg,
      flex: 1,
    },

    // Table rows and their label/value texts.
    row: {
      alignItems: 'center',
      borderBottomColor: T.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      justifyContent: 'space-between',
      minHeight: 45,
      paddingHorizontal: 14,
    },

    // Grey row label.
    rowLabel: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    // The last row has no line below it.
    rowLast: {
      borderBottomWidth: 0,
    },

    // Bold row value with equal-width digits.
    rowValue: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontVariant: ['tabular-nums'],
      fontWeight: FONT_WEIGHT.medium,
    },

    // Table card, its small upper-case title, and the space above it.
    sectionCard: {
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderColor: isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0',
      borderRadius: 16,
      borderWidth: 1,
      overflow: 'hidden',
    },

    // Institutional Properties launch preview masthead & KPI grid (matches SymbolPropertiesScreen).
    propertiesMasthead: {
      paddingHorizontal: 2,
      paddingBottom: 14,
    },
    propertiesSymbol: {
      color: T.text,
      fontSize: FONT_SIZE.hero,
      lineHeight: 29,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: -0.6,
    },
    propertiesName: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      marginTop: 3,
    },
    propertiesDescriptor: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      marginTop: 4,
    },
    propertiesCard: {
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderColor: isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0',
      borderRadius: 16,
      borderWidth: 1,
      overflow: 'hidden',
    },
    propertiesKpiRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
    },
    propertiesKpiRowBottom: {
      borderTopColor: isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7',
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    propertiesKpiCell: {
      flex: 1,
      minWidth: 0,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    propertiesKpiCellRight: {
      borderLeftColor: isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7',
      borderLeftWidth: StyleSheet.hairlineWidth,
    },
    propertiesKpiLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
      textTransform: 'uppercase',
    },
    propertiesKpiVal: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontVariant: ['tabular-nums'],
      fontWeight: FONT_WEIGHT.semibold,
      marginTop: 6,
    },
    propertiesSkeleton: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#E5E7EB',
      borderRadius: 5,
      height: 16,
      marginTop: 8,
    },

    // Small grey upper-case table title.
    sectionTitle: {
      color: T.textSub,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.8,
      marginBottom: 7,
      textTransform: 'uppercase',
    },

    // Space above the table.
    sectionWrap: {
      marginTop: 16,
    },

    // Symbol text and the square icon box (light blue tint).
    symbol: {
      color: T.text,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.3,
    },

    // Square icon box with a light blue tint.
    symbolMark: {
      alignItems: 'center',
      backgroundColor: isDark ? 'rgba(59,130,246,0.14)' : 'rgba(37,99,235,0.08)',
      borderColor: T.border,
      borderRadius: 10,
      borderWidth: 1,
      height: 40,
      justifyContent: 'center',
      width: 40,
    },
  });
}

// Ready-made style sets for the two standard themes, built once when the file loads.
const DARK_QUOTE_INFO_SHELL_STYLES = createQuoteInfoShellStyles(GDark, true);
const LIGHT_QUOTE_INFO_SHELL_STYLES = createQuoteInfoShellStyles(GLight, false);

// Returns the ready-made style set for the standard dark or light theme; builds a new one only for
// other color sets.
function makeStyles(T: ThemeColors, isDark: boolean) {
  if (T === GDark && isDark) return DARK_QUOTE_INFO_SHELL_STYLES;
  if (T === GLight && !isDark) return LIGHT_QUOTE_INFO_SHELL_STYLES;
  return createQuoteInfoShellStyles(T, isDark);
}
