// =============================================================================
// FILE: src/features/trade/OrderTicketLaunchShell.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the lightweight, non-interactive look-alike skeleton of the New Order
// ticket screen shown for a split second while the full interactive Order
// Ticket route mounts. This makes tapping Buy/Sell/New Order feel instant.
//
// HOW IT WORKS:
// - Reads already-cached live Bid/Ask/Spread from `useLiveQuoteSnapshot` (doing
//   zero extra network fetches) and pre-fills the user's default lot volume from
//   `useUserPreferences`.
// - Freezes theme lookups when `active={false}` and caches static dark/light
//   `StyleSheet` objects at module scope so toggling app themes or idle renders
//   cost almost nothing.
// - Only the Back button is interactive here; as soon as the real Order Ticket
//   screen mounts, this shell is hidden.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { normalizeSymbol } from '../../domain/symbols';
import { FastPressable } from '../../ui/components/FastPressable';
import { GDark, GLight } from '../../ui/theme/glass';
import { useTheme, type ThemeColors } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { useTranslation } from '../../i18n/useTranslation';
import { hasDisplayableLiveQuotePrice } from '../quotes/liveQuoteSnapshot';
import { useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// The iPhone look of this preview (a still copy of the iOS New Order screen).
import { OrderTicketIosLaunchPreview } from './OrderTicketIosLayout';

// True on iPhone: the preview is then the still copy of the iOS New Order screen.
const ORDER_TICKET_SHELL_IOS_LOOK = Platform.OS === 'ios';

// Props controlling which symbol to display, Back handling, and whether live ticks repaint.
type OrderTicketLaunchShellProps = Readonly<{
  symbol: string;
  onBack: () => void;
  backLatencyLabel?: string;

  /** When true, live ticks repaint bid/ask. Off while hidden. */
  active?: boolean;
}>;

/**
 * Lightweight New Order preview shown while the full ticket loads.
 * Seeds bid/ask from the already-cached live quote store (no new network work).
 */
export const OrderTicketLaunchShell = memo(function OrderTicketLaunchShell({
  symbol,
  onBack,
  backLatencyLabel = 'orderTicket.shell.back',
  active = false,
}: OrderTicketLaunchShellProps) {
  // Normalize the incoming symbol name and read safe-area insets for header/bottom spacing.
  const normalizedSymbol = normalizeSymbol(symbol || 'EURUSD');
  const insets = useSafeAreaInsets();

  // Freeze theme while the shell is hidden so theme taps skip this host.
  const T = useTheme({ active });
  const { t } = useTranslation();
  const isDark = useIsDarkTheme({ active });

  // Pre-fill the lot volume label from the user's saved default trade volume preference.
  const tradeVolume = useUserPreferences((s) => s.tradeVolume);
  const resolvedVolume = tradeVolume > 0 ? tradeVolume : 0.01;
  const volumeLabel = resolvedVolume.toFixed(2);

  // Look up the cached dark/light stylesheet without rebuilding styles on every render.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const sellColor = T.trading.sell.primary;
  const buyColor = T.trading.buy.primary;

  // Read cached spread without triggering any extra network requests.
  const liveQuote = useLiveQuoteSnapshot(normalizedSymbol, active);
  const displayable = hasDisplayableLiveQuotePrice(liveQuote);
  const spreadText = displayable && typeof liveQuote?.spread === 'number'
    ? parseFloat(Number(liveQuote.spread).toFixed(1)).toString()
    : '--';

  // iPhone look: the real New Order screen has a different layout on iOS (OrderTicketIosLayout.tsx),
  // so the preview shown before it must look the same, or the screen would jump when the real one
  // takes over. Only the Back button works here, as on Android.
  if (ORDER_TICKET_SHELL_IOS_LOOK) {
    return (
      <View style={[styles.root, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}>
        <OrderTicketIosLaunchPreview
          T={T}
          isDark={isDark}
          t={t}
          topInset={insets.top}
          symbol={normalizedSymbol}
          volumeLabel={volumeLabel}
          bid={displayable && typeof liveQuote?.bid === 'number' ? liveQuote.bid : 0}
          ask={displayable && typeof liveQuote?.ask === 'number' ? liveQuote.ask : 0}
          active={active}
          onBack={onBack}
          backLatencyLabel={backLatencyLabel}
        />
      </View>
    );
  }

  // Render the look-alike Order Ticket layout so the handoff to the real ticket looks seamless:
  // 1. Header with interactive Back button and symbol name
  // 2. Non-interactive placeholders matching Order Type, Volume, SL/TP, Execution Graph, Metrics, and SELL/BUY CTAs
  return (
    <View
      style={[styles.root, { paddingBottom: insets.bottom }]}
      testID="order-ticket-launch-shell"
    >
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 6 },
          Platform.OS === 'ios' && {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
      >
        <FastPressable
          onPress={onBack}
          activateOnPressIn
          activateOnTouchStart
          latencyLabel={backLatencyLabel}
          latencyBudgetMs={50}
          unstable_pressDelay={0}
          hitSlop={{ top: 24, bottom: 24, left: 24, right: 24 }}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={24} color={T.text} />
        </FastPressable>

        <View style={styles.headerCenter}>
          <Text style={styles.headerSymbol}>{normalizedSymbol.replace(/\//g, '')}</Text>
        </View>

        <View style={styles.symbolButton}>
          <Ionicons name="logo-usd" size={20} color={T.accent} />
        </View>
      </View>

      <View
        style={[
          styles.body,
          Platform.OS === 'ios' && {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
      >
        <Text style={styles.sectionTitle}>ORDER TYPE</Text>
        <View style={styles.orderTypeRow}>
          <View style={[styles.orderTypeTab, styles.orderTypeTabActive, { borderColor: buyColor }]}>
            <Text style={[styles.orderTypeText, styles.orderTypeTextActive]}>Market Execution</Text>
          </View>
          <View style={[styles.orderTypeTab, styles.orderTypeTabLocked]}>
            <Text style={styles.orderTypeText}>Buy Limit</Text>
            <Ionicons name="lock-closed" size={12} color={T.textMuted} />
          </View>
          <View style={[styles.orderTypeTab, styles.orderTypeTabLocked]}>
            <Text style={styles.orderTypeText}>Sell Limit</Text>
            <Ionicons name="lock-closed" size={12} color={T.textMuted} />
          </View>
        </View>

        <View style={styles.volumeSection}>
          <Text style={styles.rowLabel}>Volume</Text>
          <View style={styles.volumeStepper}>
            <View style={styles.volumeButton}>
              <Ionicons name="remove" size={18} color={T.textSub} />
            </View>
            <View style={styles.volumeCenter}>
              <Text style={styles.volumeNumber}>{volumeLabel}</Text>
            </View>
            <View style={styles.volumeButton}>
              <Ionicons name="add" size={18} color={T.textSub} />
            </View>
          </View>
        </View>

        <View style={styles.quickRow}>
          {[0.01, 0.05, 0.10, 0.50, 1.00].map((value) => (
            <View key={value} style={styles.quickPill}>
              <Text style={styles.quickText}>{value.toFixed(2)}</Text>
            </View>
          ))}
        </View>

        <View style={styles.hairline} />
        <View style={styles.sltpRow}>
          <View style={styles.sltpGroup}>
            <Text style={styles.sltpAction}>-</Text>
            <Text style={styles.sltpLabel}>SL</Text>
            <Text style={styles.sltpAction}>+</Text>
          </View>
          <View style={styles.sltpGroup}>
            <Text style={styles.sltpAction}>-</Text>
            <Text style={styles.sltpLabel}>TP</Text>
            <Text style={styles.sltpAction}>+</Text>
          </View>
        </View>

        <View style={styles.infoRow}>
          <Text style={styles.rowLabel}>{t('Fill Policy')}</Text>
          <Text style={styles.rowValue}>{t('Immediate or Cancel')}</Text>
        </View>
        <View style={styles.hairline} />

        <View style={styles.executionGraphPlaceholder} />

        <View style={styles.infoRow}>
          <Text style={styles.rowLabel}>{t('Spread')}</Text>
          <Text style={styles.rowValue}>{spreadText !== '--' ? `${spreadText} ${t('pts')}` : '--'}</Text>
        </View>
        <View style={styles.hairline} />
        <View style={styles.infoRow}>
          <Text style={styles.rowLabel}>{t('Margin')}</Text>
          <Text style={styles.rowValue}>--</Text>
        </View>
        <View style={styles.hairline} />
        <View style={styles.infoRow}>
          <Text style={styles.rowLabel}>{t('Acc. Leverage')}</Text>
          <Text style={styles.rowValue}>--</Text>
        </View>
        <View style={styles.hairline} />

        <View style={styles.execRow}>
          <View style={[styles.execBtn, { backgroundColor: sellColor }]}>
            <Text style={styles.execCta}>SELL</Text>
            <Text style={styles.execLots}>{volumeLabel} Lots</Text>
          </View>
          <View style={[styles.execBtn, { backgroundColor: buyColor }]}>
            <Text style={styles.execCta}>BUY</Text>
            <Text style={styles.execLots}>{volumeLabel} Lots</Text>
          </View>
        </View>
      </View>
    </View>
  );
});

// Creates the StyleSheet for the Order Ticket launch skeleton using the active theme palette.
function createOrderTicketShellStyles(T: ThemeColors, isDark: boolean) {
  const elevated = T.glass1;

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: T.bg,
    },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 14,
      zIndex: 10,
    },

    backButton: {
      width: 44,
      height: 44,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },

    headerCenter: {
      flex: 1,
      alignItems: 'center',
    },

    headerSymbol: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
    },

    symbolButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(59,130,246,0.12)' : 'rgba(37,99,235,0.08)',
      borderWidth: 1,
      borderColor: T.border,
    },

    body: {
      paddingHorizontal: 16,
      paddingTop: 6,
    },

    sectionTitle: {
      color: T.textSub,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 1,
      textTransform: 'uppercase',
      marginTop: 10,
      marginBottom: 2,
    },

    orderTypeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingTop: 6,
      paddingBottom: 2,
      overflow: 'hidden',
    },

    orderTypeTab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: elevated,
      borderWidth: 1,
      borderColor: T.border,
    },

    orderTypeTabActive: {
      backgroundColor: isDark ? 'rgba(34,211,238,0.1)' : T.glass3,
    },

    orderTypeTabLocked: {
      opacity: 0.58,
    },

    orderTypeText: {
      color: T.textSub,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    orderTypeTextActive: {
      color: T.text,
    },

    volumeSection: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 8,
    },

    rowLabel: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
    },

    volumeStepper: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 40,
      borderRadius: 8,
      backgroundColor: elevated,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: T.border,
    },

    volumeButton: {
      width: 40,
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
    },

    volumeCenter: {
      paddingHorizontal: 16,
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: T.border,
    },

    volumeNumber: {
      color: T.text,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.uiSemibold,
      fontVariant: ['tabular-nums'],
    },

    quickRow: {
      flexDirection: 'row',
      gap: 5,
      paddingBottom: 4,
    },

    quickPill: {
      flex: 1,
      paddingVertical: 6,
      borderRadius: 6,
      backgroundColor: elevated,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: T.border,
    },

    quickText: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    hairline: {
      height: 1,
      backgroundColor: T.border,
    },

    sltpRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 18,
      paddingVertical: 16,
    },

    sltpGroup: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    sltpAction: {
      color: T.accent,
      fontSize: FONT_SIZE.hero,
      lineHeight: 28,
      fontWeight: FONT_WEIGHT.bold,
    },

    sltpLabel: {
      flex: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
    },

    infoRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
    },

    rowValue: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.medium,
      fontVariant: ['tabular-nums'],
    },

    executionGraphPlaceholder: {
      height: 180,
      width: '100%',
      marginTop: 12,
      borderRadius: 12,
      backgroundColor: T.bg,
    },

    execRow: {
      flexDirection: 'row',
      direction: 'ltr',
      paddingHorizontal: 12,
      paddingVertical: 6,
      gap: 8,
    },

    execBtn: {
      flex: 1,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 14,
    },

    execCta: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.5,
    },

    execLots: {
      color: 'rgba(255,255,255,0.8)',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      marginTop: 2,
      fontVariant: ['tabular-nums'],
    },
  });
}

// Pre-built dark and light stylesheets reused across mounts to keep shell creation near-zero cost.
const DARK_ORDER_TICKET_SHELL_STYLES = createOrderTicketShellStyles(GDark, true);
const LIGHT_ORDER_TICKET_SHELL_STYLES = createOrderTicketShellStyles(GLight, false);

// Returns a pre-cached stylesheet for the standard dark/light themes, or builds one for custom themes.
function makeStyles(T: ThemeColors, isDark: boolean) {
  if (T === GDark && isDark) return DARK_ORDER_TICKET_SHELL_STYLES;
  if (T === GLight && !isDark) return LIGHT_ORDER_TICKET_SHELL_STYLES;
  return createOrderTicketShellStyles(T, isDark);
}
