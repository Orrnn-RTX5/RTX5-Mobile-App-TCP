// =============================================================================
// FILE: src/features/specification/SymbolSpecificationModal.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the "Symbol Specification" (Contract Properties) UI — both as an
// embeddable scrollable view (`SymbolSpecificationSurface`) and as a full-screen
// modal (`SymbolSpecificationModal`) opened from the Quotes or Chart screen.
//
// WHAT THE USER SEES:
// - Key contract rules (digits, contract size, spread, stop level, min/max lot
//   volume, swap long/short, execution mode).
// - Margin rates table (initial & maintenance margin per order type).
// - Commission tiers and daily quote/trade market-hours schedule (Sunday–Saturday).
//
// WORDS USED:
// - Contract size: how many units of the underlying asset equal 1.00 lot.
// - Swap: overnight financing fee or credit charged when holding a trade.
// - Margin rate: collateral percentage or amount required to open/hold a trade.
// =============================================================================

import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { MODAL_SUPPORTED_ORIENTATIONS } from '../../ui/overlayModalProps';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTheme, type ThemeColors } from '../../ui/theme/useTheme';
import { resolveSymbolDescription } from '../../utils/symbolDescription';
import {
  buildSymbolSpecificationSnapshot,
  type DisplayRow,
  formatSpecContractSize,
  formatSpecDate,
  formatSpecGroupedNumber,
  formatSpecNumber,
  formatSpecSpread,
  type SymbolSpecificationCommissionSchedule,
  type SymbolSpecificationMarginRate,
  type SymbolSpecificationMarginSpread,
  type SymbolSpecificationSession,
  WEEKDAYS,
} from './symbolSpecificationModel';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Props for the embeddable specification table surface (used inside both the
// full-screen dialog and any inline specification panel).
export interface SymbolSpecificationSurfaceProps {
  symbol: string;
  instrument?: unknown;
  fallbackInstrument?: unknown;
  requestStatus?: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
  scrollable?: boolean;
}

// Props for the full-screen popup version, adding open/close control.
export interface SymbolSpecificationModalProps extends SymbolSpecificationSurfaceProps {
  isOpen: boolean;
  onClose: () => void;
}

// Placeholder rows shown in the Margin Rates table when a broker server does
// not send detailed per-order-type margin tiers, so the table keeps its shape.
const DEFAULT_FALLBACK_MARGIN_RATES: readonly SymbolSpecificationMarginRate[] = [
  {
    label: 'Market Buy',
    range: null,
    initial: null,
    maintenance: null,
    initialPerLot: null,
    maintenancePerLot: null,
    initialPerLotApproximate: false,
    maintenancePerLotApproximate: false,
    currency: null,
  },
  {
    label: 'Market Sell',
    range: null,
    initial: null,
    maintenance: null,
    initialPerLot: null,
    maintenancePerLot: null,
    initialPerLotApproximate: false,
    maintenancePerLotApproximate: false,
    currency: null,
  },
];

// Turns server labels like "floatingRate" or "notional_value" into clean
// lowercase words for the Margin Rates section header.
const formatMarginHeadingPart = (value: string): string =>
  value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

// Validates a broker info URL so tapping the symbol banner only opens standard
// web links (http or https) and ignores malformed or unsafe schemes.
const safeWebUrl = (value: string | null): string | null => {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
};

type SpecStyles = ReturnType<typeof makeStyles>;

// Maps each property value type to a small Ionicons badge displayed on the left
// side of every specification row.
const MARKER_ICON_MAP: Record<NonNullable<DisplayRow['kind']>, keyof typeof Ionicons.glyphMap> = {
  text: 'document-text-outline',
  integer: 'layers-outline',
  decimal: 'analytics-outline',
  enum: 'options-outline',
  calendar: 'calendar-outline',
};

// Renders the tiny framed icon next to a row label and switches its tint when
// the user taps to highlight that row.
const PropertyMarker = ({
  kind = 'text',
  selected = false,
  isDark,
  styles,
}: {
  kind?: DisplayRow['kind'];
  selected?: boolean;
  isDark: boolean;
  styles: SpecStyles;
}) => {
  const iconName = MARKER_ICON_MAP[kind] ?? 'document-text-outline';
  const iconColor = selected
    ? isDark
      ? '#FFFFFF'
      : '#1D4ED8'
    : isDark
      ? '#94A3B8'
      : '#64748B';

  return (
    <View style={[styles.markerBox, selected && styles.markerBoxSelected]}>
      <Ionicons name={iconName} size={12} color={iconColor} />
    </View>
  );
};

// Renders a vertical list of two-column (label | value) specification rows.
// Rows with a null value are omitted so optional fields only appear when the
// broker actually provides them.
const PropertyRows = ({
  rows,
  rowKeyPrefix = 'prop',
  selectedRowKey = null,
  onSelectRow,
  startStripeIndex = 0,
  isDark,
  styles,
}: {
  rows: DisplayRow[];
  rowKeyPrefix?: string;
  selectedRowKey?: string | null;
  onSelectRow?: (key: string) => void;
  startStripeIndex?: number;
  isDark: boolean;
  styles: SpecStyles;
}) => {
  // Drop rows that have no value at all (null means "hide row", whereas "—"
  // means "keep row visible and show a muted dash").
  const availableRows = rows.filter(
    (row): row is DisplayRow & { value: string } => row.value !== null,
  );

  if (availableRows.length === 0) return null;

  return (
    <View>
      {availableRows.map((row, index) => {
        const rowKey = `${rowKeyPrefix}:${row.label}`;
        const isSelected = selectedRowKey === rowKey;
        const isEven = (startStripeIndex + index) % 2 === 0;
        const isMissingPlaceholder = row.value === '—' || row.value === '-';

        return (
          <Pressable
            key={row.label}
            onPress={() => onSelectRow?.(rowKey)}
            style={[
              styles.gridRow,
              isEven ? styles.rowEven : styles.rowOdd,
              isSelected && styles.rowSelected,
            ]}
          >
            <View style={styles.labelCell}>
              <PropertyMarker
                kind={row.kind}
                selected={isSelected}
                isDark={isDark}
                styles={styles}
              />
              <Text
                style={[styles.labelText, isSelected && styles.textSelected]}
                numberOfLines={1}
              >
                {row.label}
              </Text>
            </View>
            <View style={styles.valueCell}>
              <Text
                style={[
                  styles.valueText,
                  isMissingPlaceholder && styles.textMuted,
                  row.tone === 'positive' && styles.textPositive,
                  row.tone === 'negative' && styles.textNegative,
                  isSelected && styles.textSelected,
                ]}
                numberOfLines={1}
              >
                {row.value}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};

// Renders a shaded full-width sub-heading bar (for example "Swap rates") that
// separates major tables inside the specification card.
const SectionHeading = ({
  title,
  rowKey,
  selectedRowKey,
  onSelectRow,
  styles,
}: {
  title: string;
  rowKey?: string;
  selectedRowKey?: string | null;
  onSelectRow?: (key: string) => void;
  styles: SpecStyles;
}) => {
  const isSelected = Boolean(rowKey && selectedRowKey === rowKey);

  return (
    <Pressable
      onPress={rowKey ? () => onSelectRow?.(rowKey) : undefined}
      style={[styles.headingRow, isSelected && styles.rowSelected]}
    >
      <View style={styles.labelCell}>
        <Text
          style={[styles.headingText, isSelected && styles.textSelected]}
          numberOfLines={1}
        >
          {title}
        </Text>
      </View>
      <View style={styles.valueCell} />
    </Pressable>
  );
};

// Renders the 7-day (Sunday through Saturday) market-hours table with separate
// columns for "Quotes" (when prices stream) and "Trade" (when orders are allowed).
const SessionTable = ({
  sessions,
  timeZone,
  selectedRowKey,
  onSelectRow,
  isDark,
  styles,
}: {
  sessions: SymbolSpecificationSession[];
  timeZone: string | null;
  selectedRowKey?: string | null;
  onSelectRow?: (key: string) => void;
  isDark: boolean;
  styles: SpecStyles;
}) => {
  const headerKey = 'sessions:header';
  const isHeaderSelected = selectedRowKey === headerKey;

  // When the broker provides at least one session window, closed days (like
  // Saturday) stay blank; when no schedule exists at all, every day shows "—".
  const hasAnySessionSchedule = sessions.some(
    s => s.quotes.length > 0 || s.trade.length > 0,
  );

  // Render the 3-column header (Sessions + timezone, Quotes, Trade) followed by
  // one row per weekday from Sunday through Saturday.
  return (
    <View accessibilityLabel="Sessions">
      <Pressable
        onPress={() => onSelectRow?.(headerKey)}
        style={[styles.headingRow, isHeaderSelected && styles.rowSelected]}
      >
        <View style={styles.sessionDayCol}>
          <Text style={[styles.headingText, isHeaderSelected && styles.textSelected]}>
            Sessions{timeZone ? ` (${timeZone})` : ''}
          </Text>
        </View>
        <View style={styles.sessionTimeCol}>
          <Text
            style={[
              styles.headingText,
              styles.rightAlign,
              isHeaderSelected && styles.textSelected,
            ]}
          >
            Quotes
          </Text>
        </View>
        <View style={styles.sessionTimeCol}>
          <Text
            style={[
              styles.headingText,
              styles.rightAlign,
              isHeaderSelected && styles.textSelected,
            ]}
          >
            Trade
          </Text>
        </View>
      </Pressable>

      {sessions.map((session, index) => {
        const rowKey = `session:${session.day}`;
        const isSelected = selectedRowKey === rowKey;
        const hasQuotes = session.quotes.length > 0;
        const hasTrade = session.trade.length > 0;
        const emptyCellText = hasAnySessionSchedule ? '' : '—';

        return (
          <Pressable
            key={session.day}
            onPress={() => onSelectRow?.(rowKey)}
            style={[
              styles.gridRow,
              index % 2 === 0 ? styles.rowEven : styles.rowOdd,
              isSelected && styles.rowSelected,
            ]}
          >
            <View style={styles.sessionDayCol}>
              <PropertyMarker
                kind="calendar"
                selected={isSelected}
                isDark={isDark}
                styles={styles}
              />
              <Text style={[styles.labelText, isSelected && styles.textSelected]}>
                {session.label}
              </Text>
            </View>
            <View style={styles.sessionTimeCol}>
              <Text
                style={[
                  styles.valueText,
                  !hasQuotes && styles.textMuted,
                  isSelected && styles.textSelected,
                ]}
                numberOfLines={1}
              >
                {hasQuotes ? session.quotes.join(', ') : emptyCellText}
              </Text>
            </View>
            <View style={styles.sessionTimeCol}>
              <Text
                style={[
                  styles.valueText,
                  !hasTrade && styles.textMuted,
                  isSelected && styles.textSelected,
                ]}
                numberOfLines={1}
              >
                {hasTrade ? session.trade.join(', ') : emptyCellText}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};

// Renders broker commission schedules (for example fee per lot or volume-based
// commission tiers). Hidden completely when the symbol has no commission rows.
const CommissionTable = ({
  schedules,
  selectedRowKey,
  onSelectRow,
  isDark,
  styles,
}: {
  schedules: SymbolSpecificationCommissionSchedule[];
  selectedRowKey?: string | null;
  onSelectRow?: (key: string) => void;
  isDark: boolean;
  styles: SpecStyles;
}) => {
  if (schedules.length === 0) return null;

  return (
    <View accessibilityLabel="Commission">
      {schedules.map((schedule, scheduleIndex) => (
        <View key={`${schedule.title}-${scheduleIndex}`}>
          <SectionHeading
            rowKey={`commission-heading:${scheduleIndex}`}
            selectedRowKey={selectedRowKey}
            onSelectRow={onSelectRow}
            title={`${schedule.title}${schedule.description ? ` | ${schedule.description}` : ''}`}
            styles={styles}
          />
          {schedule.tiers.map((tier, tierIndex) => {
            const label = tier.range ?? tier.label ?? 'Commission';
            const rowKey = `commission:${scheduleIndex}:${tierIndex}`;
            const isSelected = selectedRowKey === rowKey;

            return (
              <Pressable
                key={`${label}-${tierIndex}`}
                onPress={() => onSelectRow?.(rowKey)}
                style={[
                  styles.gridRow,
                  tierIndex % 2 === 0 ? styles.rowEven : styles.rowOdd,
                  isSelected && styles.rowSelected,
                ]}
              >
                <View style={styles.labelCell}>
                  <PropertyMarker
                    kind="decimal"
                    selected={isSelected}
                    isDark={isDark}
                    styles={styles}
                  />
                  <Text
                    style={[styles.labelText, isSelected && styles.textSelected]}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                </View>
                <View style={styles.valueCell}>
                  <Text
                    style={[styles.valueText, isSelected && styles.textSelected]}
                    numberOfLines={1}
                  >
                    {tier.value}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
};

// Renders spread-margin definitions (paired Leg A and Leg B positions that
// qualify for reduced collateral requirements). Omitted when none are configured.
const MarginSpreadsTable = ({
  spreads,
  selectedRowKey,
  onSelectRow,
  styles,
}: {
  spreads: SymbolSpecificationMarginSpread[];
  selectedRowKey?: string | null;
  onSelectRow?: (key: string) => void;
  styles: SpecStyles;
}) => {
  if (spreads.length === 0) return null;

  return (
    <View accessibilityLabel="Spreads">
      <View style={styles.headingRow}>
        <View style={styles.spreadNameCol}>
          <Text style={styles.headingText}>Spreads</Text>
        </View>
        <View style={styles.spreadLegCol}>
          <Text style={styles.headingText}>Leg A</Text>
        </View>
        <View style={styles.spreadLegCol}>
          <Text style={styles.headingText}>Leg B</Text>
        </View>
        <View style={styles.spreadMarginCol}>
          <Text style={[styles.headingText, styles.rightAlign]}>Margin</Text>
        </View>
      </View>
      {spreads.map((spread, index) => {
        const rowKey = `spread:${index}`;
        const isSelected = selectedRowKey === rowKey;

        return (
          <Pressable
            key={`${spread.name}-${index}`}
            onPress={() => onSelectRow?.(rowKey)}
            style={[
              styles.gridRow,
              index % 2 === 0 ? styles.rowEven : styles.rowOdd,
              isSelected && styles.rowSelected,
            ]}
          >
            <View style={styles.spreadNameCol}>
              <Text style={[styles.labelText, isSelected && styles.textSelected]}>
                {spread.name}
              </Text>
            </View>
            <View style={styles.spreadLegCol}>
              <Text style={[styles.labelText, isSelected && styles.textSelected]}>
                {spread.legA}
              </Text>
            </View>
            <View style={styles.spreadLegCol}>
              <Text style={[styles.labelText, isSelected && styles.textSelected]}>
                {spread.legB}
              </Text>
            </View>
            <View style={styles.spreadMarginCol}>
              <Text style={[styles.valueText, isSelected && styles.textSelected]}>
                {spread.margin ?? '—'}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};

// Renders the 5-column Margin Rates table showing Initial margin (collateral
// needed to open a trade) and Maintenance margin (collateral needed to keep it
// open), both as raw rates and as currency amounts per 1.00 lot.
const MarginRatesTable = ({
  rates,
  mode,
  basis,
  currency,
  asOf,
  selectedRowKey,
  onSelectRow,
  isDark,
  styles,
}: {
  rates: SymbolSpecificationMarginRate[];
  mode: string | null;
  basis: string | null;
  currency: string | null;
  asOf: number | string | null;
  selectedRowKey?: string | null;
  onSelectRow?: (key: string) => void;
  isDark: boolean;
  styles: SpecStyles;
}) => {
  // Build the descriptive table heading from optional mode, basis, and currency metadata.
  const effectiveRates = rates.length > 0 ? rates : DEFAULT_FALLBACK_MARGIN_RATES;
  const headingDetails = [mode, basis]
    .filter((value): value is string => Boolean(value))
    .map(formatMarginHeadingPart);

  if (currency) headingDetails.push(currency.toUpperCase());
  const heading =
    headingDetails.length > 0
      ? `Margin rates: ${headingDetails.join(', ')}`
      : 'Margin rates';

  const asOfText = formatSpecDate(asOf);
  const perLotHeading = currency ? `${currency.toLowerCase()} / lot` : 'usd / lot';

  // Formats a per-lot collateral number, prefixing "~" if the broker flagged it
  // as an estimate and appending the row currency only when it differs from the header.
  const formatPerLot = (
    value: number | null,
    rowCurrency: string | null,
    approximate: boolean,
  ): string => {
    if (value === null) return '—';
    const formatted = formatSpecGroupedNumber(value, 2, 2) ?? '—';
    const prefixed = `${approximate ? '~' : ''}${formatted}`;
    if (!rowCurrency || rowCurrency.toUpperCase() === currency?.toUpperCase()) return prefixed;

    return `${prefixed} ${rowCurrency}`;
  };

  const headerKey = 'margin-rates:header';
  const isHeaderSelected = selectedRowKey === headerKey;

  // Render the 5-column header (label, Initial, per-lot, Maint., per-lot) and
  // each margin rate row, inserting a group sub-header whenever a tiered order type starts.
  return (
    <View accessibilityLabel="Margin rates">
      <Pressable
        onPress={() => onSelectRow?.(headerKey)}
        style={[styles.headingRow, isHeaderSelected && styles.rowSelected]}
      >
        <View style={styles.marginLabelCol}>
          <Text
            style={[styles.headingText, isHeaderSelected && styles.textSelected]}
            numberOfLines={1}
          >
            {heading}
          </Text>
          {asOfText ? (
            <Text style={[styles.asOfSubtext, isHeaderSelected && styles.textSelected]}>
              As of {asOfText}
            </Text>
          ) : null}
        </View>
        <View style={styles.marginValCol}>
          <Text
            style={[
              styles.headingText,
              styles.rightAlign,
              isHeaderSelected && styles.textSelected,
            ]}
          >
            Initial
          </Text>
        </View>
        <View style={styles.marginValCol}>
          <Text
            style={[
              styles.headingText,
              styles.rightAlign,
              isHeaderSelected && styles.textSelected,
            ]}
          >
            {perLotHeading}
          </Text>
        </View>
        <View style={styles.marginValCol}>
          <Text
            style={[
              styles.headingText,
              styles.rightAlign,
              isHeaderSelected && styles.textSelected,
            ]}
          >
            Maint.
          </Text>
        </View>
        <View style={styles.marginValCol}>
          <Text
            style={[
              styles.headingText,
              styles.rightAlign,
              isHeaderSelected && styles.textSelected,
            ]}
          >
            {perLotHeading}
          </Text>
        </View>
      </Pressable>

      {effectiveRates.map((rate, index) => {
        // Detect the first volume tier of a new order-type group so we render a group title row above it.
        const groupStart =
          Boolean(rate.range) &&
          (index === 0 || effectiveRates[index - 1]?.label !== rate.label);

        const groupKey = `margin-group:${rate.label}:${index}`;
        const isGroupSelected = selectedRowKey === groupKey;
        const rowKey = `margin-rate:${rate.label}:${rate.range ?? 'all'}:${index}`;
        const isRowSelected = selectedRowKey === rowKey;

        const initialText = formatSpecGroupedNumber(rate.initial, 7, 7) ?? '—';
        const initialPerLotText = formatPerLot(
          rate.initialPerLot,
          rate.currency,
          rate.initialPerLotApproximate,
        );

        const maintenanceText = formatSpecGroupedNumber(rate.maintenance, 7, 7) ?? '—';
        const maintenancePerLotText = formatPerLot(
          rate.maintenancePerLot,
          rate.currency,
          rate.maintenancePerLotApproximate,
        );

        return (
          <React.Fragment key={`${rate.label}-${rate.range ?? 'all'}-${index}`}>
            {groupStart && (
              <Pressable
                onPress={() => onSelectRow?.(groupKey)}
                style={[styles.gridRow, styles.rowEven, isGroupSelected && styles.rowSelected]}
              >
                <View style={styles.marginLabelCol}>
                  <PropertyMarker
                    kind="decimal"
                    selected={isGroupSelected}
                    isDark={isDark}
                    styles={styles}
                  />
                  <Text
                    style={[styles.labelText, isGroupSelected && styles.textSelected]}
                    numberOfLines={1}
                  >
                    {rate.label}
                  </Text>
                </View>
                <View style={styles.marginValCol} />
                <View style={styles.marginValCol} />
                <View style={styles.marginValCol} />
                <View style={styles.marginValCol} />
              </Pressable>
            )}
            <Pressable
              onPress={() => onSelectRow?.(rowKey)}
              style={[
                styles.gridRow,
                index % 2 === 0 ? styles.rowEven : styles.rowOdd,
                isRowSelected && styles.rowSelected,
              ]}
            >
              <View style={[styles.marginLabelCol, rate.range ? styles.indentedRange : null]}>
                {rate.range ? (
                  <Text
                    style={[styles.labelText, isRowSelected && styles.textSelected]}
                    numberOfLines={1}
                  >
                    {rate.range}
                  </Text>
                ) : (
                  <>
                    <PropertyMarker
                      kind="decimal"
                      selected={isRowSelected}
                      isDark={isDark}
                      styles={styles}
                    />
                    <Text
                      style={[styles.labelText, isRowSelected && styles.textSelected]}
                      numberOfLines={1}
                    >
                      {rate.label}
                    </Text>
                  </>
                )}
              </View>
              <View style={styles.marginValCol}>
                <Text
                  style={[
                    styles.valueText,
                    initialText === '—' && styles.textMuted,
                    isRowSelected && styles.textSelected,
                  ]}
                  numberOfLines={1}
                >
                  {initialText}
                </Text>
              </View>
              <View style={styles.marginValCol}>
                <Text
                  style={[
                    styles.valueText,
                    initialPerLotText === '—' && styles.textMuted,
                    isRowSelected && styles.textSelected,
                  ]}
                  numberOfLines={1}
                >
                  {initialPerLotText}
                </Text>
              </View>
              <View style={styles.marginValCol}>
                <Text
                  style={[
                    styles.valueText,
                    maintenanceText === '—' && styles.textMuted,
                    isRowSelected && styles.textSelected,
                  ]}
                  numberOfLines={1}
                >
                  {maintenanceText}
                </Text>
              </View>
              <View style={styles.marginValCol}>
                <Text
                  style={[
                    styles.valueText,
                    maintenancePerLotText === '—' && styles.textMuted,
                    isRowSelected && styles.textSelected,
                  ]}
                  numberOfLines={1}
                >
                  {maintenancePerLotText}
                </Text>
              </View>
            </Pressable>
          </React.Fragment>
        );
      })}
    </View>
  );
};

// Main embeddable specification surface. Normalizes raw broker data into a
// snapshot and renders the symbol banner, contract rules, swap rates,
// commissions, trading sessions, spread margins, and margin rates tables.
export const SymbolSpecificationSurface: React.FC<SymbolSpecificationSurfaceProps> = React.memo(({
  symbol,
  instrument,
  fallbackInstrument,
  requestStatus = 'ready',
  scrollable = true,
}) => {
  const T = useTheme();
  const isDark = useIsDarkTheme();

  // Recompute themed styles only when the active theme palette or dark mode changes.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);

  // Merge live broker contract details with fallback catalog identity fields once per payload.
  const snapshot = useMemo(
    () => buildSymbolSpecificationSnapshot(instrument, fallbackInstrument),
    [fallbackInstrument, instrument],
  );

  // Hedged margin (collateral for opposite Buy + Sell positions on the same
  // symbol) can either be a fixed contract value or use the larger leg only.
  const hedgedMargin =
    snapshot.marginHedgedUseLeg === true
      ? 'calculate using larger leg'
      : formatSpecNumber(snapshot.marginHedged);

  // When trading is disabled on a symbol, hide order-execution and lot-volume
  // rules behind dashes so users are not misled into thinking orders work.
  const isTradeDisabled = snapshot.tradeMode?.trim().toLowerCase() === 'disabled';

  // Core contract properties shown in the top key/value table:
  // classification metadata, precision/spread/margin rules, execution/volume
  // limits, overnight swaps, and optional bond/option contract fields.
  const mainRows: DisplayRow[] = [
    { label: 'ISIN', value: snapshot.isin, kind: 'text' },
    { label: 'Category', value: snapshot.category, kind: 'text' },
    { label: 'Exchange', value: snapshot.exchange ?? '—', kind: 'text' },
    { label: 'CFI', value: snapshot.cfi, kind: 'text' },
    { label: 'Sector', value: snapshot.sector ?? '—', kind: 'enum' },
    { label: 'Industry', value: snapshot.industry, kind: 'enum' },
    { label: 'Country', value: snapshot.country, kind: 'text' },
    { label: 'Digits', value: formatSpecNumber(snapshot.digits, 0) ?? '—', kind: 'integer' },
    { label: 'Contract size', value: formatSpecContractSize(snapshot) ?? '—', kind: 'decimal' },
    { label: 'Spread', value: formatSpecSpread(snapshot) ?? '—', kind: 'integer' },
    { label: 'Stops level', value: formatSpecNumber(snapshot.stopsLevel) ?? '—', kind: 'integer' },
    { label: 'Margin currency', value: snapshot.marginCurrency ?? '—', kind: 'text' },
    { label: 'Profit currency', value: snapshot.profitCurrency ?? '—', kind: 'text' },
    { label: 'Calculation', value: snapshot.calculationMode ?? '—', kind: 'enum' },
    { label: 'Tick size', value: formatSpecNumber(snapshot.tickSize), kind: 'decimal' },
    { label: 'Tick value', value: formatSpecNumber(snapshot.tickValue), kind: 'decimal' },
    { label: 'Initial margin', value: formatSpecNumber(snapshot.marginInitial), kind: 'decimal' },
    {
      label: 'Maintenance margin',
      value: formatSpecNumber(snapshot.marginMaintenance),
      kind: 'decimal',
    },
    { label: 'Hedged margin', value: hedgedMargin ?? '—', kind: 'decimal' },
    { label: 'Chart mode', value: snapshot.chartMode ?? '—', kind: 'enum' },
    { label: 'Subscription', value: snapshot.subscription, kind: 'enum' },
    { label: 'Ticks history', value: snapshot.ticksHistory, kind: 'enum' },
    {
      label: 'Liquidity rate',
      value: formatSpecGroupedNumber(snapshot.liquidityRate, 3, 3),
      kind: 'decimal',
    },
    { label: 'Trade', value: snapshot.tradeMode ?? '—', kind: 'enum' },
    {
      label: 'Execution',
      value: (isTradeDisabled ? null : snapshot.executionMode) ?? '—',
      kind: 'enum',
    },
    {
      label: 'GTC mode',
      value: (isTradeDisabled ? null : snapshot.gtcMode) ?? '—',
      kind: 'enum',
    },
    {
      label: 'Filling',
      value: (isTradeDisabled ? null : snapshot.fillingMode) ?? '—',
      kind: 'enum',
    },
    {
      label: 'Expiration',
      value: (isTradeDisabled ? null : snapshot.expirationMode) ?? '—',
      kind: 'enum',
    },
    {
      label: 'Orders',
      value: (isTradeDisabled ? null : snapshot.orderMode) ?? '—',
      kind: 'enum',
    },
    {
      label: 'Minimal volume',
      value: (isTradeDisabled ? null : formatSpecNumber(snapshot.minVolume)) ?? '—',
      kind: 'decimal',
    },
    {
      label: 'Maximal volume',
      value: (isTradeDisabled ? null : formatSpecNumber(snapshot.maxVolume)) ?? '—',
      kind: 'decimal',
    },
    {
      label: 'Volume step',
      value: (isTradeDisabled ? null : formatSpecNumber(snapshot.volumeStep)) ?? '—',
      kind: 'decimal',
    },
    {
      label: 'Volume limit',
      value: isTradeDisabled ? null : formatSpecNumber(snapshot.volumeLimit),
      kind: 'decimal',
    },
    { label: 'Swap type', value: snapshot.swapMode ?? '—', kind: 'enum' },
    { label: 'Swap long', value: formatSpecNumber(snapshot.swapLong) ?? '—', kind: 'decimal' },
    { label: 'Swap short', value: formatSpecNumber(snapshot.swapShort) ?? '—', kind: 'decimal' },
    { label: 'First trade', value: formatSpecDate(snapshot.startTime), kind: 'calendar' },
    { label: 'Last trade', value: formatSpecDate(snapshot.expirationTime), kind: 'calendar' },
    { label: 'Face value', value: formatSpecNumber(snapshot.faceValue), kind: 'decimal' },
    {
      label: 'Accrued interest',
      value: formatSpecNumber(snapshot.accruedInterest),
      kind: 'decimal',
    },
    { label: 'Option type', value: snapshot.optionRight, kind: 'enum' },
    { label: 'Option exercise', value: snapshot.optionMode, kind: 'enum' },
    { label: 'Underlying', value: snapshot.underlying, kind: 'text' },
    { label: 'Strike price', value: formatSpecNumber(snapshot.optionStrike), kind: 'decimal' },
  ];

  // Build daily overnight swap multiplier rows (for example 3x on triple-swap
  // Wednesday). Weekdays always render (with "—" if missing); weekends hide unless set.
  const swapRateRows: DisplayRow[] = WEEKDAYS.map(day => {
    const value = snapshot.swapRates[day.key];
    const isStandardWeekday = day.key !== 'sunday' && day.key !== 'saturday';

    return {
      label: day.label,
      value:
        typeof value === 'number'
          ? formatSpecNumber(value)
          : value ?? (isStandardWeekday ? '—' : null),
      kind: 'calendar',
    };
  });

  // Resolve optional external webpage link, human-readable symbol description,
  // and whether the fresh specification network request is still in flight.
  const pageUrl = safeWebUrl(snapshot.pageUrl);
  const displayDescription = resolveSymbolDescription(symbol, snapshot.description) || null;
  const isRequestPending = requestStatus === 'loading' || requestStatus === 'idle';
  const isSymbolBannerSelected = selectedRowKey === 'symbol-banner';

  const body = (
    <View style={styles.surfaceInner} testID="symbol-specification-surface">
      {/* Symbol Identity Banner */}
      <Pressable
        onPress={() => {
          setSelectedRowKey('symbol-banner');
          if (pageUrl) void Linking.openURL(pageUrl);
        }}
        style={[
          styles.bannerRow,
          isSymbolBannerSelected && styles.rowSelected,
        ]}
      >
        <View style={styles.bannerLeft}>
          <View style={[styles.markerBox, styles.bannerIconBox]}>
            <Ionicons
              name="information-circle-outline"
              size={13}
              color={
                isSymbolBannerSelected
                  ? isDark
                    ? '#FFFFFF'
                    : '#1D4ED8'
                  : isDark
                    ? '#60A5FA'
                    : T.trading.buy.primary
              }
            />
          </View>
          <Text
            style={[
              styles.bannerText,
              pageUrl ? styles.bannerLinkText : null,
              isSymbolBannerSelected && styles.textSelected,
            ]}
            numberOfLines={1}
          >
            {symbol}
            {displayDescription ? `, ${displayDescription}` : ''}
          </Text>
        </View>
        {pageUrl ? (
          <Ionicons
            name="open-outline"
            size={14}
            color={
              isSymbolBannerSelected
                ? isDark
                  ? '#FFFFFF'
                  : '#1D4ED8'
                : isDark
                  ? '#60A5FA'
                  : T.trading.buy.primary
            }
          />
        ) : null}
      </Pressable>

      {isRequestPending ? (
        <View style={styles.loadingState} accessibilityRole="progressbar">
          <ActivityIndicator size="small" color={T.trading.buy.primary} />
          <Text style={styles.loadingText}>Loading current specification...</Text>
        </View>
      ) : (
        <>
          <PropertyRows
            rows={mainRows}
            rowKeyPrefix="main"
            selectedRowKey={selectedRowKey}
            onSelectRow={setSelectedRowKey}
            isDark={isDark}
            styles={styles}
          />

          <View accessibilityLabel="Swap rates">
            <SectionHeading
              rowKey="swap-rates:header"
              selectedRowKey={selectedRowKey}
              onSelectRow={setSelectedRowKey}
              title="Swap rates"
              styles={styles}
            />
            <PropertyRows
              rows={swapRateRows}
              rowKeyPrefix="swap"
              selectedRowKey={selectedRowKey}
              onSelectRow={setSelectedRowKey}
              isDark={isDark}
              styles={styles}
            />
          </View>

          <CommissionTable
            schedules={snapshot.commissionSchedules}
            selectedRowKey={selectedRowKey}
            onSelectRow={setSelectedRowKey}
            isDark={isDark}
            styles={styles}
          />

          <SessionTable
            sessions={snapshot.sessions}
            timeZone={snapshot.sessionTimeZone}
            selectedRowKey={selectedRowKey}
            onSelectRow={setSelectedRowKey}
            isDark={isDark}
            styles={styles}
          />

          <MarginSpreadsTable
            spreads={snapshot.marginSpreads}
            selectedRowKey={selectedRowKey}
            onSelectRow={setSelectedRowKey}
            styles={styles}
          />

          <MarginRatesTable
            rates={snapshot.marginRates}
            mode={snapshot.marginRatesMode}
            basis={snapshot.marginRatesBasis}
            currency={snapshot.marginRatesCurrency}
            asOf={snapshot.marginRatesAsOf}
            selectedRowKey={selectedRowKey}
            onSelectRow={setSelectedRowKey}
            isDark={isDark}
            styles={styles}
          />
        </>
      )}
    </View>
  );

  // Allow callers to embed the raw card directly inside an existing scroll container.
  if (!scrollable) {
    return body;
  }

  return (
    <ScrollView
      style={styles.scrollSurface}
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
    >
      {body}
    </ScrollView>
  );
});

// Full-screen slide-up popup wrapper around SymbolSpecificationSurface, adding
// a title bar (with help documentation link and close icon) and a bottom Close button.
export const SymbolSpecificationModal: React.FC<SymbolSpecificationModalProps> = ({
  isOpen,
  symbol,
  instrument,
  fallbackInstrument,
  requestStatus = 'ready',
  onClose,
}) => {
  const T = useTheme();
  const isDark = useIsDarkTheme();

  // Build themed dialog styles once per theme change.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  if (!isOpen) return null;

  return (
    <Modal
      visible={isOpen}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      supportedOrientations={MODAL_SUPPORTED_ORIENTATIONS}
    >
      <SafeAreaProvider>
        <SafeAreaView style={styles.backdrop} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.dialogContainer} testID="symbol-specification-dialog">
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Specification</Text>
            <View style={styles.headerActions}>
              <Pressable
                accessibilityLabel="Symbol specification help"
                onPress={() => {
                  void Linking.openURL(
                    'https://www.metatrader5.com/en/terminal/help/trading/market_watch#specification',
                  );
                }}
                style={styles.headerBtn}
              >
                <Ionicons name="help-circle-outline" size={18} color={T.textSub} />
              </Pressable>
              <Pressable
                accessibilityLabel="Close symbol specification"
                onPress={onClose}
                style={styles.headerBtn}
              >
                <Ionicons name="close" size={18} color={T.text} />
              </Pressable>
            </View>
          </View>

          {/* Body */}
          <View style={styles.bodyOuter}>
            <SymbolSpecificationSurface
              symbol={symbol}
              instrument={instrument}
              fallbackInstrument={fallbackInstrument}
              requestStatus={requestStatus}
              scrollable
            />
          </View>

          {/* Footer */}
          <View style={styles.footer}>
            <Pressable style={styles.closeFooterBtn} onPress={onClose}>
              <Text style={styles.closeFooterBtnText}>Close</Text>
            </Pressable>
          </View>
        </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

const cachedSpecDarkStyles = new WeakMap<ThemeColors, ReturnType<typeof createSpecStyles>>();
const cachedSpecLightStyles = new WeakMap<ThemeColors, ReturnType<typeof createSpecStyles>>();

function makeStyles(T: ThemeColors, isDark: boolean) {
  const cache = isDark ? cachedSpecDarkStyles : cachedSpecLightStyles;
  const hit = cache.get(T);
  if (hit) return hit;
  const created = createSpecStyles(T, isDark);
  cache.set(T, created);
  return created;
}

// Builds the light/dark themed stylesheet for the specification popup and tables.
function createSpecStyles(T: ThemeColors, isDark: boolean) {
  const cardBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(148,163,184,0.18)' : '#E3E8F0';
  const cellDivider = isDark ? 'rgba(255,255,255,0.06)' : '#EEF2F7';
  const sectionBg = isDark ? '#252525' : '#F8FAFC';
  const sectionBorder = isDark ? 'rgba(255,255,255,0.09)' : '#E3E8F0';

  return StyleSheet.create({
    // --- Dialog Shell & Top Header ---
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.65)',
      justifyContent: 'center',
      padding: 12,
    },

    dialogContainer: {
      flex: 1,
      maxHeight: '92%',
      backgroundColor: T.bg,
      borderWidth: 1,
      borderColor: cardBorder,
      borderRadius: 18,
      overflow: 'hidden',
    },

    header: {
      height: 46,
      backgroundColor: cardBg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: sectionBorder,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
    },

    headerTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    headerBtn: {
      width: 30,
      height: 30,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 8,
    },

    // --- Scroll Surface & Symbol Identity Banner ---
    bodyOuter: {
      flex: 1,
      paddingHorizontal: 10,
      paddingTop: 10,
    },

    scrollSurface: {
      flex: 1,
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: cardBorder,
      borderRadius: 16,
      overflow: 'hidden',
    },

    surfaceInner: {
      backgroundColor: cardBg,
      borderWidth: 1,
      borderColor: cardBorder,
      borderRadius: 16,
      overflow: 'hidden',
    },

    bannerRow: {
      minHeight: 38,
      backgroundColor: sectionBg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: sectionBorder,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 10,
      paddingVertical: 7,
      gap: 8,
    },

    bannerLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    bannerIconBox: {
      backgroundColor: isDark ? 'rgba(96,165,250,0.12)' : 'rgba(37,99,235,0.08)',
      borderColor: isDark ? 'rgba(96,165,250,0.22)' : 'rgba(37,99,235,0.16)',
    },

    bannerText: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      flex: 1,
    },

    bannerLinkText: {
      color: isDark ? '#60A5FA' : T.trading.buy.primary,
    },

    // --- Specification Grid Rows, Headings & Value Typography ---
    gridRow: {
      minHeight: 34,
      flexDirection: 'row',
      alignItems: 'stretch',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: cellDivider,
    },

    rowEven: {
      backgroundColor: cardBg,
    },

    rowOdd: {
      backgroundColor: cardBg,
    },

    rowSelected: {
      backgroundColor: isDark ? 'rgba(52,125,255,0.20)' : 'rgba(37,99,235,0.10)',
    },

    headingRow: {
      minHeight: 34,
      backgroundColor: sectionBg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: sectionBorder,
      flexDirection: 'row',
      alignItems: 'stretch',
    },

    headingText: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    asOfSubtext: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.xs,
    },

    labelCell: {
      width: '44%',
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
      gap: 8,
    },

    valueCell: {
      width: '56%',
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: cellDivider,
      justifyContent: 'center',
      alignItems: 'flex-end',
      paddingHorizontal: 10,
      paddingVertical: 5,
    },

    labelText: {
      color: isDark ? '#CBD5E1' : '#334155',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      flexShrink: 1,
    },

    valueText: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'right',
      fontVariant: ['tabular-nums'],
    },

    textMuted: {
      color: isDark ? '#64748B' : '#94A3B8',
    },

    textPositive: {
      color: '#22C55E',
    },

    textNegative: {
      color: '#EF4444',
    },

    textSelected: {
      color: isDark ? '#FFFFFF' : '#1D4ED8',
    },

    rightAlign: {
      textAlign: 'right',
    },

    // --- Row Icon Badges & Multi-Column Tables (Sessions, Spreads, Margin Rates) ---
    markerBox: {
      width: 21,
      height: 21,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(148,163,184,0.08)' : 'rgba(100,116,139,0.07)',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: isDark ? 'rgba(148,163,184,0.16)' : 'rgba(100,116,139,0.16)',
      alignItems: 'center',
      justifyContent: 'center',
    },

    markerBoxSelected: {
      backgroundColor: isDark ? 'rgba(96,165,250,0.22)' : 'rgba(37,99,235,0.14)',
      borderColor: isDark ? 'rgba(96,165,250,0.40)' : 'rgba(37,99,235,0.30)',
    },

    sessionDayCol: {
      width: '38.5%',
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
      gap: 8,
    },

    sessionTimeCol: {
      width: '30.75%',
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: cellDivider,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
    },

    spreadNameCol: {
      width: '38.5%',
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
    },

    spreadLegCol: {
      width: '20.5%',
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: cellDivider,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
    },

    spreadMarginCol: {
      width: '20.5%',
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: cellDivider,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
    },

    marginLabelCol: {
      width: '36%',
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
      gap: 8,
    },

    indentedRange: {
      paddingLeft: 28,
    },

    marginValCol: {
      width: '16%',
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: cellDivider,
      justifyContent: 'center',
      paddingHorizontal: 5,
      paddingVertical: 5,
    },

    // --- Loading Indicator & Dialog Footer ---
    loadingState: {
      minHeight: 180,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      gap: 10,
    },

    loadingText: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.sm,
    },

    footer: {
      height: 52,
      backgroundColor: cardBg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: sectionBorder,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
    },

    closeFooterBtn: {
      minWidth: 112,
      height: 34,
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
      borderWidth: 1,
      borderColor: cardBorder,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 18,
    },

    closeFooterBtnText: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
  });
}
