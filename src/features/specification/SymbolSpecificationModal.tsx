// =============================================================================
// FILE: src/features/specification/SymbolSpecificationModal.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the institutional "Symbol Specification" (Contract Properties) UI —
// both as an embeddable view (`SymbolSpecificationSurface`, used by the
// dedicated Properties screen and Chart Specification screen) and as a
// full-screen modal (`SymbolSpecificationModal`).
//
// DESIGN ARCHITECTURE:
// Shares the exact monochrome institutional surface grammar (#121212 / #1E1E1E
// dark, #F2F4F8 / #FFFFFF light, 16px card radius, 1px hairline border,
// tabular numerals) of Quote Details and Market Statistics:
//   1. Executive 2x2 At-a-Glance KPI Grid (Contract Size, Volume Range,
//      Spread & Precision, Overnight Swaps / Execution)
//   2. Quick-Jump Section Anchor Pills for instant 1-tap navigation
//   3. Inset-Grouped Institutional Cards:
//      - Contract & Pricing (+ Reference / Classification when supplied)
//      - Execution & Orders (with semantic Trade Access pill)
//      - Volume & Lot Limits (3-column Min / Step / Max strip)
//      - Overnight Swaps & Rollover (dual Long/Short hero + weekly 3x strip)
//      - Commissions (when configured)
//      - Margin & Collateral (responsive zero-truncation per-order cards)
//      - Trading Sessions (7-day Quotes & Trade schedule highlighting Today)
// =============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from '../../i18n/useTranslation';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { MODAL_SUPPORTED_ORIENTATIONS, OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTheme, type ThemeColors } from '../../ui/theme/useTheme';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../ui/theme/typography';
import {
  buildSymbolSpecificationSnapshot,
  EMPTY_SPECIFICATION_SNAPSHOT,
  type DisplayRow,
} from './symbolSpecificationModel';
import {
  buildSpecificationPresentation,
  EMPTY_SPECIFICATION_PRESENTATION,
  type ExecutiveKpiItem,
  type FormattedMarginRateItem,
  type FormattedSessionDay,
  type SemanticTone,
  type SpecificationSectionId,
  type SwapDayCell,
} from './symbolSpecificationPresentation';
import { Mt5PropertiesSurface } from './Mt5PropertiesSurface';

// Props for the embeddable specification surface (used inside SymbolPropertiesScreen,
// ChartSpecificationScreen, and SymbolSpecificationModal).
export interface SymbolSpecificationSurfaceProps {
  symbol: string;
  instrument?: unknown;
  fallbackInstrument?: unknown;
  requestStatus?: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
  scrollable?: boolean;
  /** Visual presentation style: 'mt5' renders the flat MT5 Properties layout; 'institutional' renders grouped cards. */
  variant?: 'institutional' | 'mt5';
  /** Hide the top identity card when the host screen already renders an editorial masthead. */
  showIdentityBanner?: boolean;
  /** Show horizontal section quick-jump pills below the KPI grid. */
  showQuickNav?: boolean;
  /** Callback invoked when the user taps a section pill while `scrollable={false}`. */
  onJumpToOffset?: (offsetY: number) => void;
  /** Optional externally synced active section ID (e.g. from host scroll settlement). */
  activeSectionId?: SpecificationSectionId;
  /** Optional callback notifying the host of measured section Y offsets for scroll sync. */
  onSectionOffsetsChange?: (offsets: Readonly<Partial<Record<SpecificationSectionId, number>>>) => void;
  /** Optional retry action rendered in the degraded notice when live spec lookup fails. */
  onRetry?: () => void;
}

// Props for the full-screen modal wrapper.
export interface SymbolSpecificationModalProps extends SymbolSpecificationSurfaceProps {
  isOpen: boolean;
  onClose: () => void;
}

type SpecStyles = ReturnType<typeof makeStyles>;
type TranslateFn = (key: string) => string;

// Resolves restrained institutional tone colors (emerald / amber / crimson / neutral).
function resolveTonePalette(tone: SemanticTone, T: ThemeColors, isDark: boolean) {
  switch (tone) {
    case 'positive':
      return {
        text: isDark ? '#22C55E' : '#16A34A',
        bg: isDark ? 'rgba(34,197,94,0.12)' : 'rgba(22,163,74,0.10)',
        border: isDark ? 'rgba(34,197,94,0.28)' : 'rgba(22,163,74,0.22)',
      };
    case 'negative':
      return {
        text: isDark ? '#EF4444' : '#DC2626',
        bg: isDark ? 'rgba(239,68,68,0.12)' : 'rgba(220,38,38,0.08)',
        border: isDark ? 'rgba(239,68,68,0.28)' : 'rgba(220,38,38,0.20)',
      };
    case 'warning':
      return {
        text: isDark ? '#F59E0B' : '#D97706',
        bg: isDark ? 'rgba(245,158,11,0.12)' : 'rgba(217,119,6,0.10)',
        border: isDark ? 'rgba(245,158,11,0.28)' : 'rgba(217,119,6,0.22)',
      };
    case 'muted':
      return {
        text: T.textMuted,
        bg: isDark ? 'rgba(148,163,184,0.10)' : 'rgba(100,116,139,0.08)',
        border: isDark ? 'rgba(148,163,184,0.20)' : 'rgba(100,116,139,0.16)',
      };
    default:
      return {
        text: T.text,
        bg: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
        border: isDark ? 'rgba(148,163,184,0.20)' : '#CBD5E1',
      };
  }
}

// Uppercase grouped section header row sitting cleanly above each inset card.
const SectionOverline = React.memo(({
  title,
  meta,
  styles,
}: {
  title: string;
  meta?: string | null;
  styles: SpecStyles;
}) => (
  <View style={styles.sectionHeaderRow}>
    <Text style={styles.sectionHeaderTitle} numberOfLines={1}>
      {title}
    </Text>
    {meta ? (
      <Text style={styles.sectionHeaderMeta} numberOfLines={1}>
        {meta}
      </Text>
    ) : null}
  </View>
));

// Executive 2x2 At-a-Glance KPI summary card.
const ExecutiveKpiGrid = React.memo(({
  kpis,
  T,
  isDark,
  styles,
  t,
}: {
  kpis: readonly ExecutiveKpiItem[];
  T: ThemeColors;
  isDark: boolean;
  styles: SpecStyles;
  t: TranslateFn;
}) => {
  const topRow = kpis.slice(0, 2);
  const bottomRow = kpis.slice(2, 4);

  const renderCell = (item: ExecutiveKpiItem, isRight: boolean) => {
    const isMutedPrimary = item.value === '—';
    const primaryToneColor =
      item.valueTone && item.valueTone !== 'default'
        ? resolveTonePalette(item.valueTone, T, isDark).text
        : isMutedPrimary
          ? T.textMuted
          : T.text;
    const secondaryToneColor =
      item.secondaryTone && item.secondaryTone !== 'default'
        ? resolveTonePalette(item.secondaryTone, T, isDark).text
        : item.secondaryValue === '—'
          ? T.textMuted
          : T.text;

    return (
      <View
        key={item.id}
        style={[styles.kpiCell, isRight && styles.kpiCellRight]}
      >
        <Text style={styles.kpiLabel} numberOfLines={1}>
          {t(item.label)}
        </Text>

        {item.isDualSwap ? (
          <Text
            style={styles.kpiDualLine}
            numberOfLines={1}
            adjustsFontSizeToFit={Platform.OS === 'ios'}
            minimumFontScale={0.75}
          >
            <Text style={styles.kpiDualTag}>L </Text>
            <Text style={[styles.kpiDualVal, { color: primaryToneColor }]}>
              {item.value}
            </Text>
            <Text style={styles.kpiDualSep}>  ·  </Text>
            <Text style={styles.kpiDualTag}>S </Text>
            <Text style={[styles.kpiDualVal, { color: secondaryToneColor }]}>
              {item.secondaryValue ?? '—'}
            </Text>
          </Text>
        ) : (
          <Text
            style={[styles.kpiValue, { color: primaryToneColor }]}
            numberOfLines={1}
            adjustsFontSizeToFit={Platform.OS === 'ios'}
            minimumFontScale={0.8}
          >
            {item.value}
          </Text>
        )}

        {item.sublabel ? (
          <Text style={styles.kpiSublabel} numberOfLines={1}>
            {t(item.sublabel)}
          </Text>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.card} accessibilityLabel="Contract summary">
      <View style={styles.kpiRow}>
        {topRow.map((item, idx) => renderCell(item, idx === 1))}
      </View>
      <View style={[styles.kpiRow, styles.kpiRowBottom]}>
        {bottomRow.map((item, idx) => renderCell(item, idx === 1))}
      </View>
    </View>
  );
});

// Structured monochrome skeleton shown while the fresh specification is loading.
const SpecificationLoadingSkeleton = React.memo(({
  styles,
  t,
}: {
  styles: SpecStyles;
  t: TranslateFn;
}) => (
  <View accessibilityRole="progressbar" accessibilityLabel={t('Loading current specification...')}>
    {/* 2x2 KPI Skeleton */}
    <View style={styles.card}>
      <View style={styles.kpiRow}>
        <View style={styles.kpiCell}>
          <View style={[styles.skeletonBar, { width: '54%', height: 10 }]} />
          <View style={[styles.skeletonBar, { width: '78%', height: 18, marginTop: 8 }]} />
          <View style={[styles.skeletonBar, { width: '44%', height: 10, marginTop: 6 }]} />
        </View>
        <View style={[styles.kpiCell, styles.kpiCellRight]}>
          <View style={[styles.skeletonBar, { width: '58%', height: 10 }]} />
          <View style={[styles.skeletonBar, { width: '70%', height: 18, marginTop: 8 }]} />
          <View style={[styles.skeletonBar, { width: '48%', height: 10, marginTop: 6 }]} />
        </View>
      </View>
      <View style={[styles.kpiRow, styles.kpiRowBottom]}>
        <View style={styles.kpiCell}>
          <View style={[styles.skeletonBar, { width: '42%', height: 10 }]} />
          <View style={[styles.skeletonBar, { width: '64%', height: 18, marginTop: 8 }]} />
          <View style={[styles.skeletonBar, { width: '50%', height: 10, marginTop: 6 }]} />
        </View>
        <View style={[styles.kpiCell, styles.kpiCellRight]}>
          <View style={[styles.skeletonBar, { width: '52%', height: 10 }]} />
          <View style={[styles.skeletonBar, { width: '72%', height: 18, marginTop: 8 }]} />
          <View style={[styles.skeletonBar, { width: '46%', height: 10, marginTop: 6 }]} />
        </View>
      </View>
    </View>

    {/* Contract Rows Skeleton */}
    <View style={styles.sectionHeaderRow}>
      <View style={[styles.skeletonBar, { width: 118, height: 10 }]} />
    </View>
    <View style={styles.card}>
      {[0, 1, 2, 3, 4, 5].map(idx => (
        <View
          key={idx}
          style={[styles.kvRow, idx < 5 && styles.kvRowDivider]}
        >
          <View style={[styles.skeletonBar, { width: idx % 2 === 0 ? '36%' : '42%', height: 12 }]} />
          <View style={[styles.skeletonBar, { width: idx % 2 === 0 ? '28%' : '22%', height: 13 }]} />
        </View>
      ))}
    </View>

    <Text style={styles.loadingHint}>{t('Loading current specification...')}</Text>
  </View>
));

// Clean inset-grouped key-value rows without repetitive icon boxes or vertical column walls.
const SpecKeyValueList = React.memo(({
  rows,
  styles,
  t,
}: {
  rows: readonly DisplayRow[];
  styles: SpecStyles;
  t: TranslateFn;
}) => {
  const validRows = rows.filter(
    (row): row is DisplayRow & { value: string } => row.value !== null && row.value.trim() !== '',
  );
  if (validRows.length === 0) return null;

  return (
    <View>
      {validRows.map((row, index) => {
        const isLast = index === validRows.length - 1;
        const isMissing = row.value === '—' || row.value === '-';

        return (
          <View
            key={row.label}
            style={[styles.kvRow, !isLast && styles.kvRowDivider]}
          >
            <Text style={styles.kvLabel} numberOfLines={1}>
              {t(row.label)}
            </Text>
            <Text
              style={[
                styles.kvValue,
                isMissing && styles.textMuted,
                row.tone === 'positive' && styles.textPositive,
                row.tone === 'negative' && styles.textNegative,
              ]}
              numberOfLines={2}
            >
              {row.value}
            </Text>
          </View>
        );
      })}
    </View>
  );
});

// Weekly swap rollover multipliers as one slim row of equal day columns split by hairlines.
// The triple-swap day gets the accent colour and a short accent underline; zero days are dimmed.
// Renders nothing when the broker sent no multiplier for any day.
const SwapScheduleStrip = React.memo(({
  days,
  styles,
  t,
}: {
  days: readonly SwapDayCell[];
  styles: SpecStyles;
  t: TranslateFn;
}) => {
  if (!days.some(day => !day.isMissing)) return null;

  return (
    <View style={styles.swapWeekRow}>
      {days.map((day, index) => {
        const isZeroDay = !day.isMissing && Number.parseFloat(day.displayValue) === 0;
        return (
          <React.Fragment key={day.key}>
            {index > 0 ? <View style={styles.swapWeekDivider} /> : null}
            <View style={styles.swapWeekCell}>
              <Text
                style={[styles.swapDayLabel, day.isTriple && styles.swapDayLabelTriple]}
                numberOfLines={1}
              >
                {t(day.shortLabel)}
              </Text>
              <Text
                style={[
                  styles.swapDayVal,
                  (day.isMissing || isZeroDay) && styles.textMuted,
                  day.isTriple && styles.swapDayValTriple,
                ]}
                numberOfLines={1}
              >
                {day.displayValue}
              </Text>
              <View style={[styles.swapDayMark, day.isTriple && styles.swapDayMarkTriple]} />
            </View>
          </React.Fragment>
        );
      })}
    </View>
  );
});

// Zero-truncation responsive Margin Rate rows grouped cleanly per order type / notional tier.
const MarginRatesBlock = React.memo(({
  rates,
  meta,
  asOf,
  truncatedCount = 0,
  hasTopDivider,
  styles,
  t,
}: {
  rates: readonly FormattedMarginRateItem[];
  meta: string | null;
  asOf: string | null;
  truncatedCount?: number;
  hasTopDivider: boolean;
  styles: SpecStyles;
  t: TranslateFn;
}) => {
  if (rates.length === 0) return null;

  return (
    <View
      style={hasTopDivider ? styles.subBlockTopDivider : undefined}
      accessibilityLabel="Margin rates"
    >
      <View style={styles.subHeaderBar}>
        <View style={styles.subHeaderLeft}>
          <Text style={styles.subHeaderTitle} numberOfLines={1}>
            {t('Margin rates')}
          </Text>
          {meta ? (
            <Text style={styles.subHeaderSub} numberOfLines={1}>
              {meta}
            </Text>
          ) : null}
        </View>
        {asOf ? (
          <Text style={styles.subHeaderAsOf} numberOfLines={1}>
            {asOf}
          </Text>
        ) : null}
      </View>

      {rates.map((rate, index) => {
        const isLast = index === rates.length - 1;
        const initialPrimary = rate.initialPerLot ?? rate.initialRate ?? '—';
        const initialSub =
          rate.initialPerLot && rate.initialRate ? `${t('Rate')} ${rate.initialRate}` : null;
        const maintPrimary = rate.maintenancePerLot ?? rate.maintenanceRate ?? '—';
        const maintSub =
          rate.maintenancePerLot && rate.maintenanceRate
            ? `${t('Rate')} ${rate.maintenanceRate}`
            : null;

        return (
          <View
            key={rate.key}
            style={[styles.marginRateRow, !isLast && styles.kvRowDivider]}
          >
            <View style={styles.marginRateTitleRow}>
              <Text style={styles.marginRateLabel} numberOfLines={1}>
                {t(rate.label)}
              </Text>
              {rate.range ? (
                <View style={styles.rangeBadge}>
                  <Text style={styles.rangeBadgeText} numberOfLines={1}>
                    {rate.range}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.marginColsRow}>
              <View style={styles.marginCol}>
                <Text style={styles.marginColLabel}>{t('Initial')}</Text>
                <Text
                  style={[
                    styles.marginColVal,
                    initialPrimary === '—' && styles.textMuted,
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {initialPrimary}
                </Text>
                {initialSub ? (
                  <Text style={styles.marginColSub} numberOfLines={1}>
                    {initialSub}
                  </Text>
                ) : null}
              </View>

              <View style={styles.marginColDivider} />

              <View style={[styles.marginCol, styles.marginColRight]}>
                <Text style={styles.marginColLabel}>{t('Maintenance')}</Text>
                <Text
                  style={[
                    styles.marginColVal,
                    maintPrimary === '—' && styles.textMuted,
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {maintPrimary}
                </Text>
                {maintSub ? (
                  <Text style={styles.marginColSub} numberOfLines={1}>
                    {maintSub}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
        );
      })}

      {truncatedCount > 0 ? (
        <View style={[styles.kvRow, styles.subBlockTopDivider]}>
          <Text style={styles.kvLabel} numberOfLines={1}>
            {`+${truncatedCount} ${t('more')}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

// 7-day Trading Sessions card with generous Quotes/Trade columns and Today indicator.
const SessionsCard = React.memo(({
  days,
  hasAnySchedule,
  styles,
  t,
}: {
  days: readonly FormattedSessionDay[];
  hasAnySchedule: boolean;
  styles: SpecStyles;
  t: TranslateFn;
}) => (
  <View style={styles.card} accessibilityLabel="Sessions">
    <View style={styles.sessionHeaderRow}>
      <Text style={[styles.sessionHeaderText, styles.sessionDayCol]}>
        {t('Day')}
      </Text>
      <Text style={[styles.sessionHeaderText, styles.sessionTimeCol, styles.rightAlign]}>
        {t('Quotes')}
      </Text>
      <Text style={[styles.sessionHeaderText, styles.sessionTimeCol, styles.rightAlign]}>
        {t('Trade')}
      </Text>
    </View>

    {days.map((day, index) => {
      const isLast = index === days.length - 1;

      return (
        <View
          key={day.day}
          style={[
            styles.sessionRow,
            day.isToday && styles.sessionRowToday,
            !isLast && styles.kvRowDivider,
          ]}
        >
          {day.isToday ? <View style={styles.sessionTodayAccent} /> : null}

          <View style={styles.sessionDayCol}>
            <Text
              style={[styles.sessionDayText, day.isToday && styles.sessionDayTextToday]}
              numberOfLines={1}
            >
              {t(day.label)}
            </Text>
            {day.isToday ? (
              <View style={styles.todayTag}>
                <Text style={styles.todayTagText}>{t('Today')}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.sessionTimeCol}>
            {!day.hasQuotes && hasAnySchedule ? (
              <View style={styles.closedTag}>
                <Text style={styles.closedTagText}>{t('Closed')}</Text>
              </View>
            ) : (
              <Text
                style={[
                  styles.sessionTimeText,
                  !day.hasQuotes && styles.textMuted,
                  day.isToday && day.hasQuotes && styles.sessionTimeTextToday,
                ]}
                numberOfLines={3}
              >
                {day.hasQuotes ? day.quotesText : '—'}
              </Text>
            )}
          </View>

          <View style={styles.sessionTimeCol}>
            {!day.hasTrade && hasAnySchedule ? (
              <View style={styles.closedTag}>
                <Text style={styles.closedTagText}>{t('Closed')}</Text>
              </View>
            ) : (
              <Text
                style={[
                  styles.sessionTimeText,
                  !day.hasTrade && styles.textMuted,
                  day.isToday && day.hasTrade && styles.sessionTimeTextToday,
                ]}
                numberOfLines={3}
              >
                {day.hasTrade ? day.tradeText : '—'}
              </Text>
            )}
          </View>
        </View>
      );
    })}
  </View>
));

// Main embeddable specification surface (supports both flat MT5 Properties and institutional cards).
const InstitutionalSpecificationSurface: React.FC<SymbolSpecificationSurfaceProps> = React.memo(({
  symbol,
  instrument,
  fallbackInstrument,
  requestStatus = 'ready',
  scrollable = true,
  showIdentityBanner = true,
  showQuickNav = true,
  onJumpToOffset,
  activeSectionId: controlledActiveSectionId,
  onSectionOffsetsChange,
  onRetry,
}) => {
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  const internalScrollRef = useRef<ScrollView>(null);
  const sectionOffsetsRef = useRef<Partial<Record<SpecificationSectionId, number>>>({});
  const [internalActiveSectionId, setInternalActiveSectionId] =
    useState<SpecificationSectionId>('contract');
  const activeSectionId = controlledActiveSectionId ?? internalActiveSectionId;

  const isRequestPending = requestStatus === 'loading' || requestStatus === 'idle';
  const isDegraded = requestStatus === 'error' || requestStatus === 'unavailable';
  const canJumpToSections = showQuickNav && (scrollable || Boolean(onJumpToOffset));

  // Defer below-fold sections past the first paint frame so modal/screen open stays 60fps.
  const [belowFoldReady, setBelowFoldReady] = useState(false);

  useEffect(() => {
    if (isRequestPending) {
      setBelowFoldReady(false);
      return undefined;
    }
    let cancelled = false;
    const rafId = requestAnimationFrame(() => {
      if (!cancelled) {
        setBelowFoldReady(true);
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [isRequestPending, symbol]);

  // Skip snapshot + presentation work while the loading skeleton is displayed.
  const snapshot = useMemo(
    () =>
      isRequestPending
        ? EMPTY_SPECIFICATION_SNAPSHOT
        : buildSymbolSpecificationSnapshot(instrument, fallbackInstrument),
    [fallbackInstrument, instrument, isRequestPending],
  );

  // Build the structured institutional presentation model (WeakMap-cached).
  const model = useMemo(
    () =>
      isRequestPending
        ? EMPTY_SPECIFICATION_PRESENTATION
        : buildSpecificationPresentation(symbol, snapshot),
    [isRequestPending, snapshot, symbol],
  );

  const sectionLayoutHandlers = useMemo(() => {
    const makeHandler =
      (id: SpecificationSectionId) =>
      (event: { nativeEvent: { layout: { y: number } } }) => {
        const y = event.nativeEvent.layout.y;
        if (sectionOffsetsRef.current[id] === y) return;
        sectionOffsetsRef.current[id] = y;
        onSectionOffsetsChange?.({ ...sectionOffsetsRef.current });
      };
    return {
      contract: makeHandler('contract'),
      execution: makeHandler('execution'),
      volume: makeHandler('volume'),
      swaps: makeHandler('swaps'),
      commissions: makeHandler('commissions'),
      margin: makeHandler('margin'),
      sessions: makeHandler('sessions'),
    };
  }, [onSectionOffsetsChange]);

  const handleJumpToSection = useCallback(
    (id: SpecificationSectionId) => {
      setInternalActiveSectionId(id);
      if (!belowFoldReady) {
        setBelowFoldReady(true);
      }
      const offsetY = sectionOffsetsRef.current[id];
      if (offsetY === undefined) return;
      if (onJumpToOffset) {
        onJumpToOffset(offsetY);
        return;
      }
      if (scrollable) {
        internalScrollRef.current?.scrollTo({ y: Math.max(0, offsetY - 8), animated: true });
      }
    },
    [belowFoldReady, onJumpToOffset, scrollable],
  );

  const longSwapColor =
    model.swaps.swapLongTone !== 'default'
      ? resolveTonePalette(model.swaps.swapLongTone, T, isDark).text
      : model.swaps.swapLong === '—'
        ? T.textMuted
        : T.text;
  const shortSwapColor =
    model.swaps.swapShortTone !== 'default'
      ? resolveTonePalette(model.swaps.swapShortTone, T, isDark).text
      : model.swaps.swapShort === '—'
        ? T.textMuted
        : T.text;

  // Overnight swap rows read only what the broker sent. Swap mode "Disabled" means no swaps are
  // charged on this symbol. A unit follows the long/short values only when the swap mode names it
  // (points, or a 3-letter currency code); otherwise the Swap type row carries the unit.
  const swapModeText = snapshot.swapMode?.trim() ?? '';
  const isSwapChargeDisabled = swapModeText.toLowerCase() === 'disabled';
  const swapValueUnit = /^(?:in )?points$/i.test(swapModeText)
    ? t('pts')
    : /^[A-Z]{3}$/.test(swapModeText)
      ? swapModeText
      : null;
  const hasSwapRates = model.swaps.swapLong !== '—' || model.swaps.swapShort !== '—';
  const showSwapTypeRow = hasSwapRates || model.swaps.swapMode !== '—';
  const showSwapRollover =
    !isSwapChargeDisabled &&
    (model.swaps.tripleSwapDay !== null || model.swaps.days.some(day => !day.isMissing));

  const body = (
    <View style={styles.surfaceRoot} testID="symbol-specification-surface">
      {/* Optional identity banner (shown in standalone modal & Chart Specification; hidden on Properties which owns the masthead). */}
      {showIdentityBanner ? (
        <Pressable
          disabled={!model.pageUrl}
          onPress={model.pageUrl ? () => { void Linking.openURL(model.pageUrl!); } : undefined}
          style={[styles.card, styles.identityBanner]}
        >
          <View style={styles.identityBannerCopy}>
            <Text style={styles.identityBannerSymbol} numberOfLines={1}>
              {symbol}
            </Text>
            {model.displayDescription ? (
              <Text style={styles.identityBannerDesc} numberOfLines={1}>
                {model.displayDescription}
              </Text>
            ) : null}
          </View>
          {model.pageUrl ? (
            <Ionicons
              name="open-outline"
              size={16}
              color={isDark ? '#60A5FA' : T.trading.buy.primary}
            />
          ) : null}
        </Pressable>
      ) : null}

      {/* Dignified fallback notice if the broker spec request failed or was unavailable */}
      {isDegraded ? (
        <View style={styles.degradedNotice}>
          <Ionicons name="information-circle-outline" size={16} color={T.textSub} />
          <Text style={styles.degradedNoticeText} numberOfLines={2}>
            {t('Showing available contract metadata. Live broker rules could not be refreshed.')}
          </Text>
          {onRetry ? (
            <Pressable
              onPress={onRetry}
              hitSlop={8}
              style={styles.retryPill}
              accessibilityRole="button"
              accessibilityLabel={t('Retry')}
            >
              <Text style={styles.retryPillText}>{t('Retry')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {isRequestPending ? (
        <SpecificationLoadingSkeleton styles={styles} t={t} />
      ) : (
        <>
          {/* 1. Executive 2x2 At-a-Glance KPI Grid */}
          <ExecutiveKpiGrid
            kpis={model.kpis}
            T={T}
            isDark={isDark}
            styles={styles}
            t={t}
          />

          {/* 2. Quick-Jump Section Anchor Pills */}
          {canJumpToSections && model.navItems.length > 1 ? (
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
              showsHorizontalScrollIndicator={false}
              style={styles.jumpBarScroll}
              contentContainerStyle={styles.jumpBarContent}
            >
              {model.navItems.map(item => {
                const isActive = activeSectionId === item.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => handleJumpToSection(item.id)}
                    style={({ pressed }) => [
                      styles.jumpPill,
                      isActive && styles.jumpPillActive,
                      pressed && styles.pressedSubtle,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                  >
                    <Text
                      style={[styles.jumpPillText, isActive && styles.jumpPillTextActive]}
                      numberOfLines={1}
                    >
                      {t(item.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* 3. Contract & Pricing Section */}
          <View onLayout={sectionLayoutHandlers.contract}>
            <SectionOverline
              title={t('Contract & Pricing')}
              meta={
                snapshot.baseCurrency && snapshot.profitCurrency
                  ? `${snapshot.baseCurrency} / ${snapshot.profitCurrency}`
                  : null
              }
              styles={styles}
            />
            <View style={styles.card}>
              <SpecKeyValueList rows={model.contractRows} styles={styles} t={t} />
            </View>

            {model.classificationRows.length > 0 ? (
              <>
                <SectionOverline title={t('Instrument Reference')} styles={styles} />
                <View style={styles.card}>
                  <SpecKeyValueList rows={model.classificationRows} styles={styles} t={t} />
                </View>
              </>
            ) : null}
          </View>

          {belowFoldReady ? (
            <>
              {/* 4. Execution & Orders Section */}
              <View onLayout={sectionLayoutHandlers.execution}>
                <SectionOverline title={t('Execution & Orders')} styles={styles} />
                <View style={styles.card}>
                  <SpecKeyValueList rows={model.executionRows} styles={styles} t={t} />
                </View>

                {model.instrumentExtraRows.length > 0 ? (
                  <>
                    <SectionOverline title={t('Contract Lifecycle')} styles={styles} />
                    <View style={styles.card}>
                      <SpecKeyValueList rows={model.instrumentExtraRows} styles={styles} t={t} />
                    </View>
                  </>
                ) : null}
              </View>

              {/* 5. Volume & Lot Limits Section */}
              <View onLayout={sectionLayoutHandlers.volume}>
                <SectionOverline title={t('Volume & Lot Limits')} meta={t('Lots')} styles={styles} />
                <View style={styles.card}>
                  <View style={styles.volumeStrip}>
                    <View style={styles.volumeCell}>
                      <Text style={styles.volumeLabel}>{t('Min Lot')}</Text>
                      <Text
                        style={[
                          styles.volumeVal,
                          model.volume.minVolume === '—' && styles.textMuted,
                        ]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {model.volume.minVolume}
                      </Text>
                    </View>

                    <View style={styles.volumeDivider} />

                    <View style={styles.volumeCell}>
                      <Text style={styles.volumeLabel}>{t('Step')}</Text>
                      <Text
                        style={[
                          styles.volumeVal,
                          model.volume.stepVolume === '—' && styles.textMuted,
                        ]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {model.volume.stepVolume}
                      </Text>
                    </View>

                    <View style={styles.volumeDivider} />

                    <View style={styles.volumeCell}>
                      <Text style={styles.volumeLabel}>{t('Max Lot')}</Text>
                      <Text
                        style={[
                          styles.volumeVal,
                          model.volume.maxVolume === '—' && styles.textMuted,
                        ]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {model.volume.maxVolume}
                      </Text>
                    </View>
                  </View>

                  {model.volume.volumeLimit !== null ? (
                    <View style={[styles.kvRow, styles.subBlockTopDivider]}>
                      <Text style={styles.kvLabel} numberOfLines={1}>
                        {t('Volume limit')}
                      </Text>
                      <Text style={styles.kvValue} numberOfLines={1}>
                        {model.volume.volumeLimit}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {/* 6. Overnight Swaps & Rollover Section */}
              <View onLayout={sectionLayoutHandlers.swaps} accessibilityLabel="Swap rates">
                <SectionOverline title={t('Overnight Swaps')} styles={styles} />
                <View style={styles.card}>
                  {hasSwapRates && !isSwapChargeDisabled ? (
                    <>
                      <View style={styles.kvRow}>
                        <Text style={styles.kvLabel} numberOfLines={1}>
                          {t('Long')}
                        </Text>
                        <Text
                          style={[
                            styles.kvValue,
                            { color: longSwapColor },
                            model.swaps.swapLong === '—' && styles.textMuted,
                          ]}
                          numberOfLines={1}
                        >
                          {model.swaps.swapLong}
                          {swapValueUnit && model.swaps.swapLong !== '—' ? (
                            <Text style={styles.swapUnit}>{` ${swapValueUnit}`}</Text>
                          ) : null}
                        </Text>
                      </View>
                      <View style={[styles.kvRow, styles.subBlockTopDivider]}>
                        <Text style={styles.kvLabel} numberOfLines={1}>
                          {t('Short')}
                        </Text>
                        <Text
                          style={[
                            styles.kvValue,
                            { color: shortSwapColor },
                            model.swaps.swapShort === '—' && styles.textMuted,
                          ]}
                          numberOfLines={1}
                        >
                          {model.swaps.swapShort}
                          {swapValueUnit && model.swaps.swapShort !== '—' ? (
                            <Text style={styles.swapUnit}>{` ${swapValueUnit}`}</Text>
                          ) : null}
                        </Text>
                      </View>
                    </>
                  ) : (
                    <View style={styles.kvRow}>
                      <Text style={styles.kvLabel} numberOfLines={1}>
                        {`${t('Long')} / ${t('Short')}`}
                      </Text>
                      <Text
                        style={[styles.kvValue, !isSwapChargeDisabled && styles.textMuted]}
                        numberOfLines={1}
                      >
                        {isSwapChargeDisabled ? t('Not charged') : t('Not provided')}
                      </Text>
                    </View>
                  )}

                  {showSwapTypeRow ? (
                    <View style={[styles.kvRow, styles.subBlockTopDivider]}>
                      <Text style={styles.kvLabel} numberOfLines={1}>
                        {t('Swap type')}
                      </Text>
                      <Text
                        style={[
                          styles.kvValue,
                          model.swaps.swapMode === '—' && styles.textMuted,
                        ]}
                        numberOfLines={2}
                      >
                        {t(model.swaps.swapMode)}
                      </Text>
                    </View>
                  ) : null}

                  {showSwapRollover ? (
                    <View style={[styles.swapRolloverBlock, styles.subBlockTopDivider]}>
                      <View style={styles.swapRolloverHead}>
                        <Text style={styles.kvLabel} numberOfLines={1}>
                          {t('Triple swap')}
                        </Text>
                        <Text
                          style={[styles.kvValue, !model.swaps.tripleSwapDay && styles.textMuted]}
                          numberOfLines={1}
                        >
                          {model.swaps.tripleSwapDay ? t(model.swaps.tripleSwapDay) : '—'}
                        </Text>
                      </View>
                      <SwapScheduleStrip days={model.swaps.days} styles={styles} t={t} />
                    </View>
                  ) : null}
                </View>
              </View>

              {/* 7. Commissions Section (only when broker supplies commissions) */}
              {model.commissions.hasContent ? (
                <View onLayout={sectionLayoutHandlers.commissions} accessibilityLabel="Commission">
                  <SectionOverline title={t('Commissions')} styles={styles} />
                  <View style={styles.card}>
                    {model.commissions.schedules.map((schedule, sIdx) => (
                      <View
                        key={`${schedule.title}-${sIdx}`}
                        style={sIdx > 0 ? styles.subBlockTopDivider : undefined}
                      >
                        <View style={styles.subHeaderBar}>
                          <View style={styles.subHeaderLeft}>
                            <Text style={styles.subHeaderTitle} numberOfLines={1}>
                              {schedule.title}
                            </Text>
                            {schedule.description ? (
                              <Text style={styles.subHeaderSub} numberOfLines={1}>
                                {schedule.description}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                        {schedule.tiers.map((tier, tIdx) => {
                          const label = tier.range ?? tier.label ?? t('Commission');
                          const isLastTier = tIdx === schedule.tiers.length - 1;
                          return (
                            <View
                              key={`${label}-${tIdx}`}
                              style={[styles.kvRow, !isLastTier && styles.kvRowDivider]}
                            >
                              <Text style={styles.kvLabel} numberOfLines={1}>
                                {label}
                              </Text>
                              <Text style={styles.kvValue} numberOfLines={2}>
                                {tier.value}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    ))}

                    {model.commissions.flatCommission !== null ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvLabel} numberOfLines={1}>
                          {t('Commission')}
                        </Text>
                        <Text style={styles.kvValue} numberOfLines={1}>
                          {model.commissions.flatCommission}
                        </Text>
                      </View>
                    ) : null}

                    {model.commissions.truncatedCount > 0 ? (
                      <View style={[styles.kvRow, styles.subBlockTopDivider]}>
                        <Text style={styles.kvLabel} numberOfLines={1}>
                          {`+${model.commissions.truncatedCount} ${t('more')}`}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {/* 8. Margin & Collateral Section */}
              {model.margin.hasContent ? (
                <View onLayout={sectionLayoutHandlers.margin}>
                  <SectionOverline
                    title={t('Margin & Collateral')}
                    meta={model.margin.ratesMeta}
                    styles={styles}
                  />
                  <View style={styles.card}>
                    {model.margin.summaryRows.length > 0 ? (
                      <SpecKeyValueList rows={model.margin.summaryRows} styles={styles} t={t} />
                    ) : null}

                    <MarginRatesBlock
                      rates={model.margin.rates}
                      meta={model.margin.ratesMeta}
                      asOf={model.margin.ratesAsOf}
                      truncatedCount={model.margin.ratesTruncatedCount}
                      hasTopDivider={model.margin.summaryRows.length > 0}
                      styles={styles}
                      t={t}
                    />

                    {model.margin.spreads.length > 0 ? (
                      <View
                        style={
                          model.margin.summaryRows.length > 0 || model.margin.rates.length > 0
                            ? styles.subBlockTopDivider
                            : undefined
                        }
                        accessibilityLabel="Spreads"
                      >
                        <View style={styles.subHeaderBar}>
                          <Text style={styles.subHeaderTitle}>{t('Margin Spreads')}</Text>
                          <Text style={styles.subHeaderAsOf}>{t('Margin')}</Text>
                        </View>
                        {model.margin.spreads.map((spread, index) => {
                          const isLast = index === model.margin.spreads.length - 1;
                          return (
                            <View
                              key={`${spread.name}-${index}`}
                              style={[styles.kvRow, !isLast && styles.kvRowDivider]}
                            >
                              <View style={styles.spreadCopy}>
                                <Text style={styles.marginRateLabel} numberOfLines={1}>
                                  {spread.name}
                                </Text>
                                <Text style={styles.marginColSub} numberOfLines={1}>
                                  {spread.legA} ↔ {spread.legB}
                                </Text>
                              </View>
                              <Text
                                style={[styles.kvValue, !spread.margin && styles.textMuted]}
                                numberOfLines={1}
                              >
                                {spread.margin ?? '—'}
                              </Text>
                            </View>
                          );
                        })}
                        {model.margin.spreadsTruncatedCount > 0 ? (
                          <View style={[styles.kvRow, styles.subBlockTopDivider]}>
                            <Text style={styles.kvLabel} numberOfLines={1}>
                              {`+${model.margin.spreadsTruncatedCount} ${t('more')}`}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {/* 9. Trading Sessions Section (7-day schedule highlighting Today) */}
              <View onLayout={sectionLayoutHandlers.sessions}>
                <SectionOverline
                  title={t('Trading Sessions')}
                  meta={model.sessions.timeZone ?? t('Server time')}
                  styles={styles}
                />
                <SessionsCard
                  days={model.sessions.days}
                  hasAnySchedule={model.sessions.hasAnySchedule}
                  styles={styles}
                  t={t}
                />
              </View>
            </>
          ) : null}
        </>
      )}
    </View>
  );

  // Allow host screens (Properties / Chart Specification) to embed inside their own ScrollView.
  if (!scrollable) {
    return body;
  }

  return (
    <ScrollView
      ref={internalScrollRef}
      style={styles.scrollSurface}
      contentContainerStyle={styles.scrollSurfaceContent}
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
      showsVerticalScrollIndicator={false}
    >
      {body}
    </ScrollView>
  );
});

export const SymbolSpecificationSurface: React.FC<SymbolSpecificationSurfaceProps> = React.memo((props) => {
  if (props.variant === 'mt5') {
    const mt5Body = (
      <Mt5PropertiesSurface
        symbol={props.symbol}
        instrument={props.instrument}
        fallbackInstrument={props.fallbackInstrument}
        requestStatus={props.requestStatus}
        onRetry={props.onRetry}
      />
    );
    if (props.scrollable === false) {
      return mt5Body;
    }
    return (
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        showsVerticalScrollIndicator={false}
      >
        {mt5Body}
      </ScrollView>
    );
  }

  return <InstitutionalSpecificationSurface {...props} />;
});

// Inner overlay frame that merges modal-window insets with root insets so Android
// translucent modals never collapse padding to 0 under status/navigation bars or cutouts.
const SymbolSpecificationOverlayFrame: React.FC<{
  rootInsets: { top: number; bottom: number; left: number; right: number };
  backdropStyle: ReturnType<typeof makeStyles>['backdrop'];
  dialogStyle: ReturnType<typeof makeStyles>['dialogContainer'];
  children: React.ReactNode;
}> = ({ rootInsets, backdropStyle, dialogStyle, children }) => {
  const modalInsets = useSafeAreaInsets();
  const topInset = Math.max(modalInsets.top, rootInsets.top);
  const bottomInset = Math.max(modalInsets.bottom, rootInsets.bottom);
  const leftInset = Math.max(modalInsets.left, rootInsets.left);
  const rightInset = Math.max(modalInsets.right, rootInsets.right);

  return (
    <View
      style={[
        backdropStyle,
        {
          paddingTop: topInset + 12,
          paddingBottom: bottomInset + 12,
          paddingLeft: leftInset + 12,
          paddingRight: rightInset + 12,
        },
      ]}
    >
      <View style={dialogStyle} testID="symbol-specification-dialog">
        {children}
      </View>
    </View>
  );
};

// Full-screen slide-up dialog wrapper around SymbolSpecificationSurface.
export const SymbolSpecificationModal: React.FC<SymbolSpecificationModalProps> = React.memo(({
  isOpen,
  symbol,
  instrument,
  fallbackInstrument,
  requestStatus = 'ready',
  onClose,
}) => {
  const { t } = useTranslation();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const router = useRouter();
  const rootInsets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  if (!isOpen) return null;

  const modalContent = (
    <>
      <View style={styles.modalHeader}>
        <Text style={styles.modalHeaderTitle}>{t('Specification')}</Text>
        <View style={styles.modalHeaderActions}>
          <Pressable
            accessibilityLabel="Symbol specification help"
            onPress={() => {
              onClose();
              router.push('/settings/user-guide');
            }}
            style={styles.modalHeaderBtn}
          >
            <Ionicons name="help-circle-outline" size={18} color={T.textSub} />
          </Pressable>
          <Pressable
            accessibilityLabel="Close symbol specification"
            onPress={onClose}
            style={styles.modalHeaderBtn}
          >
            <Ionicons name="close" size={18} color={T.text} />
          </Pressable>
        </View>
      </View>

      <View style={styles.modalBodyOuter}>
        <SymbolSpecificationSurface
          symbol={symbol}
          instrument={instrument}
          fallbackInstrument={fallbackInstrument}
          requestStatus={requestStatus}
          scrollable
        />
      </View>

      <View style={styles.modalFooter}>
        <Pressable style={styles.closeFooterBtn} onPress={onClose}>
          <Text style={styles.closeFooterBtnText}>{t('Close')}</Text>
        </Pressable>
      </View>
    </>
  );

  const useIosPageSheet = () => Platform.OS === 'ios';
  if (useIosPageSheet()) {
    return (
      <Modal
        visible={isOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        allowSwipeDismissal
        backdropColor={isDark ? '#121212' : T.bg}
        onRequestClose={onClose}
        supportedOrientations={MODAL_SUPPORTED_ORIENTATIONS}
      >
        <SafeAreaProvider>
          <SafeAreaView
            style={styles.iosPageSheetContainer}
            edges={['bottom', 'left', 'right']}
            testID="symbol-specification-dialog"
          >
            {modalContent}
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    );
  }

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={isOpen}
      animationType={Platform.OS === 'ios' ? 'none' : 'slide'}
      transparent
      onRequestClose={onClose}
    >
      <SafeAreaProvider>
        <SymbolSpecificationOverlayFrame
          rootInsets={rootInsets}
          backdropStyle={styles.backdrop}
          dialogStyle={styles.dialogContainer}
        >
          {modalContent}
        </SymbolSpecificationOverlayFrame>
      </SafeAreaProvider>
    </Modal>
  );
});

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

function createSpecStyles(T: ThemeColors, isDark: boolean) {
  const panelBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const recessedBg = isDark ? 'rgba(255,255,255,0.03)' : '#F8FAFC';
  const cardBorder = isDark ? 'rgba(148,163,184,0.16)' : '#E3E8F0';
  const hairline = isDark ? 'rgba(255,255,255,0.07)' : '#EEF2F7';
  const labelColor = isDark ? 'rgba(255,255,255,0.62)' : '#64748B';
  const accentBlue = isDark ? '#5B9BFF' : '#2563EB';
  const tripleBg = isDark ? 'rgba(52,125,255,0.14)' : 'rgba(37,99,235,0.08)';

  return StyleSheet.create({
    // --- Root & Scroll Surface ---
    surfaceRoot: {
      width: '100%',
    },
    scrollSurface: {
      flex: 1,
    },
    scrollSurfaceContent: {
      paddingBottom: 20,
    },

    // --- Unified Monochrome Institutional Card Shell ---
    card: {
      borderRadius: 16,
      overflow: 'hidden',
      backgroundColor: panelBg,
      borderWidth: 1,
      borderColor: cardBorder,
    },

    // --- Optional Standalone Identity Banner ---
    identityBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginBottom: 10,
      gap: 10,
    },
    identityBannerCopy: {
      flex: 1,
      minWidth: 0,
    },
    identityBannerSymbol: {
      color: T.text,
      fontSize: FONT_SIZE.title,
      lineHeight: LINE_HEIGHT.title,
      fontWeight: FONT_WEIGHT.bold,
      letterSpacing: -0.3,
      flexShrink: 1,
      ...TEXT_METRICS,
    },
    identityBannerDesc: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 2,
      ...TEXT_METRICS,
    },

    // --- Degraded / Unavailable Notice ---
    degradedNotice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 10,
      borderRadius: 12,
      backgroundColor: recessedBg,
      borderWidth: 1,
      borderColor: cardBorder,
    },
    degradedNoticeText: {
      flex: 1,
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },
    retryPill: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)',
    },
    retryPillText: {
      color: T.text,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },

    // --- Executive 2x2 KPI Summary Card ---
    kpiRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
    },
    kpiRowBottom: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: hairline,
    },
    kpiCell: {
      flex: 1,
      minWidth: 0,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    kpiCellRight: {
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: hairline,
    },
    kpiLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    kpiValue: {
      marginTop: 2,
      color: T.text,
      fontSize: FONT_SIZE.xl,
      lineHeight: LINE_HEIGHT.xl,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      letterSpacing: -0.2,
      ...TEXT_METRICS,
    },
    kpiSublabel: {
      marginTop: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    kpiDualLine: {
      marginTop: 2,
      lineHeight: LINE_HEIGHT.xl,
      ...TEXT_METRICS,
    },
    kpiDualTag: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.semibold,
    },
    kpiDualVal: {
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
    },
    kpiDualSep: {
      color: T.textDimmed,
      fontSize: FONT_SIZE.xs,
    },
    pressedSubtle: {
      opacity: 0.72,
    },

    // --- Quick-Jump Section Pills ---
    jumpBarScroll: {
      marginTop: 12,
      marginBottom: 2,
    },
    jumpBarContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingRight: 8,
    },
    jumpPill: {
      minHeight: 30,
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
      borderWidth: 1,
      borderColor: cardBorder,
    },
    jumpPillActive: {
      backgroundColor: isDark ? '#FFFFFF' : '#0F172A',
      borderColor: isDark ? '#FFFFFF' : '#0F172A',
    },
    jumpPillText: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    jumpPillTextActive: {
      color: isDark ? '#0F172A' : '#FFFFFF',
      fontWeight: FONT_WEIGHT.semibold,
    },

    // --- Section Overline Header ---
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 4,
      marginTop: 16,
      marginBottom: 6,
      gap: 10,
    },
    sectionHeaderTitle: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.55,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    sectionHeaderMeta: {
      flexShrink: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'right',
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },

    // --- Clean Two-Column Key-Value Rows ---
    kvRow: {
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 10,
      gap: 14,
    },
    kvRowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
    },
    kvLabel: {
      color: labelColor,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.regular,
      flexShrink: 0,
      maxWidth: '46%',
      ...TEXT_METRICS,
    },
    kvValue: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      textAlign: 'right',
      ...TEXT_METRICS,
    },

    // --- Volume 3-Column Strip ---
    volumeStrip: {
      flexDirection: 'row',
      alignItems: 'stretch',
      paddingVertical: 13,
      paddingHorizontal: 6,
    },
    volumeCell: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      paddingHorizontal: 6,
    },
    volumeDivider: {
      width: StyleSheet.hairlineWidth,
      alignSelf: 'stretch',
      marginVertical: 2,
      backgroundColor: hairline,
    },
    volumeLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    volumeVal: {
      marginTop: 5,
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },

    // --- Overnight Swaps: Spec-Sheet Rows & Weekly Rollover Row ---
    // Long / Short / Swap type use the shared kvRow grammar; these keys cover the rest.
    swapUnit: {
      color: labelColor,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
    },
    swapRolloverBlock: {
      paddingHorizontal: 14,
      paddingTop: 11,
      paddingBottom: 11,
    },
    swapRolloverHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 14,
    },
    swapWeekRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      marginTop: 10,
    },
    swapWeekCell: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      paddingTop: 1,
    },
    swapWeekDivider: {
      width: StyleSheet.hairlineWidth,
      alignSelf: 'stretch',
      marginVertical: 2,
      backgroundColor: hairline,
    },
    swapDayLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.45,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    swapDayLabelTriple: {
      color: accentBlue,
    },
    swapDayVal: {
      marginTop: 3,
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    swapDayValTriple: {
      color: accentBlue,
    },
    swapDayMark: {
      width: 16,
      height: 2,
      marginTop: 3,
      borderRadius: 1,
    },
    swapDayMarkTriple: {
      backgroundColor: accentBlue,
    },

    // --- Sub-Headers, Responsive Margin Rates & Spreads ---
    subBlockTopDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: hairline,
    },
    subHeaderBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: recessedBg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
      paddingHorizontal: 14,
      paddingVertical: 9,
      gap: 10,
    },
    subHeaderLeft: {
      flex: 1,
      minWidth: 0,
    },
    subHeaderTitle: {
      color: T.text,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
    subHeaderSub: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 1,
      ...TEXT_METRICS,
    },
    subHeaderAsOf: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    marginRateRow: {
      paddingHorizontal: 14,
      paddingVertical: 11,
    },
    marginRateTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginBottom: 8,
    },
    marginRateLabel: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      flexShrink: 1,
      ...TEXT_METRICS,
    },
    rangeBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: recessedBg,
      borderWidth: 1,
      borderColor: hairline,
    },
    rangeBadgeText: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    marginColsRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
    },
    marginCol: {
      flex: 1,
      minWidth: 0,
      paddingRight: 10,
    },
    marginColRight: {
      paddingRight: 0,
      paddingLeft: 12,
    },
    marginColDivider: {
      width: StyleSheet.hairlineWidth,
      backgroundColor: hairline,
    },
    marginColLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    marginColVal: {
      marginTop: 3,
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    marginColSub: {
      marginTop: 2,
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    spreadCopy: {
      flex: 1,
      minWidth: 0,
    },

    // --- 7-Day Trading Sessions Card ---
    sessionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: recessedBg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    sessionHeaderText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.4,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    sessionRow: {
      position: 'relative',
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    sessionRowToday: {
      backgroundColor: isDark ? 'rgba(52,125,255,0.07)' : 'rgba(37,99,235,0.04)',
    },
    sessionTodayAccent: {
      position: 'absolute',
      left: 0,
      top: 6,
      bottom: 6,
      width: 2.5,
      borderTopRightRadius: 2,
      borderBottomRightRadius: 2,
      backgroundColor: accentBlue,
    },
    sessionDayCol: {
      width: '32%',
      paddingRight: 6,
    },
    sessionTimeCol: {
      width: '34%',
      alignItems: 'flex-end',
      paddingLeft: 6,
    },
    sessionDayText: {
      color: labelColor,
      fontSize: FONT_SIZE.md,
      lineHeight: LINE_HEIGHT.md,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    sessionDayTextToday: {
      color: T.text,
      fontWeight: FONT_WEIGHT.semibold,
    },
    todayTag: {
      alignSelf: 'flex-start',
      marginTop: 2,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
      backgroundColor: tripleBg,
    },
    todayTagText: {
      color: accentBlue,
      fontSize: FONT_SIZE.nano,
      lineHeight: 11,
      fontWeight: FONT_WEIGHT.semibold,
      textTransform: 'uppercase',
      letterSpacing: 0.3,
      ...TEXT_METRICS,
    },
    sessionTimeText: {
      color: T.text,
      fontSize: FONT_SIZE.sm,
      lineHeight: 17,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: TABULAR_NUMS,
      textAlign: 'right',
      ...TEXT_METRICS,
    },
    sessionTimeTextToday: {
      fontWeight: FONT_WEIGHT.semibold,
    },
    closedTag: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9',
    },
    closedTagText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },

    // --- Semantic Text Utilities ---
    textMuted: {
      color: T.textMuted,
      fontWeight: FONT_WEIGHT.regular,
    },
    textPositive: {
      color: isDark ? '#22C55E' : '#16A34A',
    },
    textNegative: {
      color: isDark ? '#EF4444' : '#DC2626',
    },
    rightAlign: {
      textAlign: 'right',
    },

    // --- Loading Skeleton ---
    skeletonBar: {
      borderRadius: 5,
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#E5E7EB',
    },
    loadingHint: {
      marginTop: 12,
      textAlign: 'center',
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      ...TEXT_METRICS,
    },

    // --- Standalone Modal Shell ---
    iosPageSheetContainer: {
      flex: 1,
      backgroundColor: isDark ? '#121212' : T.bg,
    },
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.65)',
      justifyContent: 'center',
      padding: 12,
    },
    dialogContainer: {
      flex: 1,
      maxHeight: '92%',
      backgroundColor: isDark ? '#121212' : T.bg,
      borderWidth: 1,
      borderColor: cardBorder,
      borderRadius: 20,
      overflow: 'hidden',
    },
    modalHeader: {
      minHeight: 48,
      backgroundColor: panelBg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    modalHeaderTitle: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: LETTER_SPACING.title,
      ...TEXT_METRICS,
    },
    modalHeaderActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    modalHeaderBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
    },
    modalBodyOuter: {
      flex: 1,
      paddingHorizontal: 14,
      paddingTop: 12,
    },
    modalFooter: {
      minHeight: 54,
      backgroundColor: panelBg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: hairline,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    closeFooterBtn: {
      minWidth: 120,
      minHeight: 36,
      backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#F1F5F9',
      borderWidth: 1,
      borderColor: cardBorder,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
      paddingVertical: 8,
    },
    closeFooterBtnText: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
  });
}
