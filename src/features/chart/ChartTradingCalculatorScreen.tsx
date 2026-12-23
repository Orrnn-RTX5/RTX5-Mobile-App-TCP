// =============================================================================
// FILE: ChartTradingCalculatorScreen.tsx
//
// The trading "Calculator" screen for one symbol. The user opens it from the chart's More menu. It
// lets them try out a trade without placing it:
// choose Buy or Sell, the volume (trade size in lots), and optional open and close prices. The
// screen then shows what that trade would need and give:
// required margin (money the broker holds while the trade is open), free margin, maximum lots,
// spread (gap between the buy and sell price), swap per day (overnight fee or credit), pip value
// (money per small price step) and P/L (profit or loss). Margin and profit are calculated by the
// server, so they use the real account leverage and symbol rules. Spread and swap are worked out
// on the phone from the live price and symbol details. Fast opening: when the user taps the menu
// item, a placeholder ("launch cover") shows at once. When this screen has been laid out, it tells
// the launch controller, which removes the cover. Main pieces, in order: imports, money format
// helpers, the screen component, makeStyles.
// =============================================================================

// FastPressable is the app's quick-reacting touchable, used here under the usual name Pressable.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: ChartTradingCalculatorScreen
 * 
 * Provides a mini-calculator overlay to estimate profit/loss and margin requirements
 * based on entry price, stop-loss, take-profit, and leverage before placing a trade.
 */

// Imports: icons, navigation, React, data hooks (symbol details, live prices, server calculators,
// account details), theme, translation, and small number helpers for the inputs.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View, TextInput, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../ui/components/Screen';
import { useInstrumentMeta } from '../../query/instruments';
import { useMarketData } from '../../query/websocket';
import { useMarginCalculation, useProfitCalculation } from '../../query/calculators';
import { useAccountDetails } from '../../query/accounts';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveTradingLogin } from '../../state/tradingLogin';
import { useTheme, ThemeColors } from '../../ui/theme/useTheme';
import { useTranslation } from '../../i18n/useTranslation';
import { safeRouterBack } from '../../utils/navigation';
import { formatBackendPrice } from '../../utils/backendPrice';
import { parsePositiveDecimalInput } from '../../utils/decimalInput';
import { resolveCalculatorPriceStep, stepCalculatorInput } from './calculatorInput';
import { scheduleChartActionLaunchCovered } from './chartActionLaunchController';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Quiet window (ms) before calculator inputs reach the server (see the
// debounced inputs in the component: live ticks must not POST per tick).
const CALCULATOR_INPUT_DEBOUNCE_MS = 300;

// Money with 2 decimals and the currency, or a dash when the value is missing.// Format helpers — return "—" when an input is missing so the UI never shows
// a misleading hardcoded number.
const fmtMoney = (n: number | undefined, currency: string) =>
  n === undefined || !Number.isFinite(n) ? '—' : `${n.toFixed(2)} ${currency}`;

// Pip value with 4 decimals (it is often a small number), or a dash.
const fmtPipValue = (n: number | undefined, currency: string) =>
  n === undefined || !Number.isFinite(n) ? '—' : `${n.toFixed(4)} ${currency}`;

/**
 * A fully featured trading calculator tool. Allows the user to simulate trades, calculating required margin, pip value, spread cost, and projected profits based on lot size and entry/exit prices.
 */
export function ChartTradingCalculatorScreen() {
  // Read the symbol and the launch number from the route (page address).
  const { launchRevision, symbol } = useLocalSearchParams<{
    launchRevision?: string;
    symbol: string;
  }>();

  // Theme, translation, dark mode, safe area sizes (space for notch and home bar), styles, and
  // whether this screen is the one in front. useMemo = remembers a calculated value and only
  // recalculates when the listed inputs change.
  const T = useTheme();
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const isScreenFocused = useIsFocused();

  // The launch number the chart passed when it opened this screen. It is missing when the screen
  // was opened another way; then there is no placeholder to remove.
  const parsedLaunchRevision = Number(launchRevision);
  const resolvedLaunchRevision = Number.isFinite(parsedLaunchRevision)
    ? parsedLaunchRevision
    : undefined;

  // useRef = a box that keeps a value between redraws without causing a redraw. One box says "the
  // body has been laid out", the other remembers which launch was already reported.
  const launchBodyLaidOutRef = useRef(false);
  const scheduledCoverageRevisionRef = useRef<number | null>(null);

  // Tells the launch controller that the real screen now covers the placeholder, but only once,
  // and only when the screen is in front, has a launch number and has been laid out. useCallback =
  // keeps the same function between redraws so children do not redraw for nothing.
  const scheduleLaunchCoverageIfReady = useCallback(() => {
    if (
      !isScreenFocused
      || resolvedLaunchRevision === undefined
      || !launchBodyLaidOutRef.current
      || scheduledCoverageRevisionRef.current === resolvedLaunchRevision
    ) {
      return;
    }

    // Remember this launch, then ask the controller to remove the placeholder after the next
    // frames.
    scheduledCoverageRevisionRef.current = resolvedLaunchRevision;
    scheduleChartActionLaunchCovered('calculator', resolvedLaunchRevision);
  }, [isScreenFocused, resolvedLaunchRevision]);

  // Called when the screen body gets its size on screen.
  const handleLaunchBodyLayout = useCallback(() => {
    launchBodyLaidOutRef.current = true;
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  // useEffect = runs after the screen is drawn and again when the listed values change. Also try
  // when focus or the launch number changes.
  useEffect(() => {
    scheduleLaunchCoverageIfReady();
  }, [scheduleLaunchCoverageIfReady]);

  // The symbol to calculate for. Gold is the fallback.
  const currentSymbol = symbol || 'XAU/USD';

  // Load the symbol details and the live price, only while the screen is in front.
  // Real broker meta + live market quote
  const { data: meta } = useInstrumentMeta(currentSymbol, isScreenFocused);
  const liveQuotes = useMarketData([currentSymbol], isScreenFocused);
  const liveQuote = liveQuotes[currentSymbol];

  // Live bid (sell price) and ask (buy price). The mid price is halfway between them, or whichever
  // one is known.
  const liveBid = typeof liveQuote?.bid === 'number' ? liveQuote.bid : undefined;
  const liveAsk = typeof liveQuote?.ask === 'number' ? liveQuote.ask : undefined;
  const liveMid = liveBid !== undefined && liveAsk !== undefined
    ? (liveBid + liveAsk) / 2
    : (liveBid ?? liveAsk);

  // useState = a value the screen remembers; changing it redraws the screen. The user's inputs:
  // buy or sell, volume in lots, and the open and close prices as typed text. Empty price text
  // means "use the market price".
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [lotSize, setLotSize] = useState('0.01');
  const [openPrice, setOpenPrice] = useState('');
  const [closePrice, setClosePrice] = useState('');

  // The minus / plus buttons next to the volume. Moves by one volume step of the symbol and stays
  // between the symbol's minimum and maximum volume.
  /**
   * Increments or decrements the simulated lot size, clamping it within the symbol's allowed min/max trade volume limits.
   */
  const adjustLotSize = (amount: number) => {
    setLotSize((prev) => {
      const step = meta?.stepVolume || 0.01;

      return stepCalculatorInput(prev, amount < 0 ? -1 : 1, step,

        // If the text is not a usable number, keep it as it is.
        meta?.minVolume || step, meta?.minVolume || step, meta?.maxVolume || Infinity) ?? prev;
    });
  };

  // The logged-in trading account and its details (for leverage: how many times the broker
  // multiplies your money; 1:100 means 1 dollar controls 100 dollars).
  // ── Resolve inputs ──────────────────────────────────────────────────────
  const accountLogin = resolveTradingLogin();
  const { data: account } = useAccountDetails(accountLogin, isScreenFocused);
  const leverage = account?.leverage;

  // Volume as a number; 0 when the text is not a valid positive number.
  const lots = parsePositiveDecimalInput(lotSize) ?? 0;

  // Market prices for this side: a buy opens at the ask and closes at the bid; a sell is the
  // reverse.
  const marketOpen = (side === 'buy' ? liveAsk : liveBid) ?? liveMid;
  const marketClose = (side === 'buy' ? liveBid : liveAsk) ?? liveMid;

  // Prices used in the calculation: the typed price, or the market price when the box is empty.
  const effectiveOpen = openPrice.trim() ? parsePositiveDecimalInput(openPrice) : marketOpen;
  const effectiveClose = closePrice.trim() ? parsePositiveDecimalInput(closePrice) : marketClose;

  // Debounced calculator inputs (300 ms). Live ticks change the effective
  // prices on every tick while the price boxes are empty, and typing/stepper
  // taps change them just as fast; without this pause each tick fired fresh
  // margin + profit POSTs (the 503 storm). The screen paints from the typed
  // values, only the server calculations wait for a quiet moment.
  const [debouncedInputs, setDebouncedInputs] = useState(() => ({
    side,
    lots,
    effectiveOpen,
    effectiveClose,
  }));
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedInputs({ side, lots, effectiveOpen, effectiveClose });
    }, CALCULATOR_INPUT_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [side, lots, effectiveOpen, effectiveClose]);

  // The smallest price step of the symbol, used by the price minus / plus buttons.
  const priceStep = resolveCalculatorPriceStep(meta);

  // Price minus / plus buttons: move the open or close price by one step. If the box is empty,
  // start from the market price.
  const adjustPrice = (field: 'open' | 'close', direction: -1 | 1) => {
    const setter = field === 'open' ? setOpenPrice : setClosePrice;
    const fallback = field === 'open' ? marketOpen : marketClose;
    setter((previous) => stepCalculatorInput(previous, direction, priceStep, fallback) ?? previous);
  };

  // Rough pip size when the symbol has no price step: 0.01 for Yen pairs, 0.0001 for others.
  const pipMultiplier = currentSymbol.includes('JPY') ? 100 : 10000;

  // Currency shown next to money values.
  // Backend `/calculate/margin` and `/calculate/profit` return Required Margin,
  // Free Margin, Pip Value, and P/L denominated in the ACCOUNT currency (not
  // the instrument's quote/profit currency — e.g. EURNZD on a USD account returns USD!).
  const accountCurrency = account?.currency?.trim().toUpperCase() || 'USD';
  const swapCurrency = meta?.profitCurrency?.trim().toUpperCase() || accountCurrency;

  // Ask the server for the margin. Only when there is an account and a volume above zero.
  // ── Server-side margin calculation ──────────────────────────────────────
  // POST /api/v2/calculate/margin — uses actual account leverage and broker specs.
  // Replaces the old hardcoded formula: (lots * contractSize * price) / 2000.
  const { data: marginResult, isFetching: marginFetching } = useMarginCalculation(
    accountLogin && debouncedInputs.lots > 0
      ? { account_login: accountLogin, symbol: currentSymbol, side: debouncedInputs.side, volume: debouncedInputs.lots }
      : null,
  );

  // Ask the server for the profit. Only when there is a volume and both prices.
  // ── Server-side profit calculation ──────────────────────────────────────
  // POST /api/v2/calculate/profit — accurate currency conversion and contract math.
  // Replaces the old formula: (close - open) * lots * contractSize * sign.
  const { data: profitResult, isFetching: profitFetching } = useProfitCalculation(
    debouncedInputs.lots > 0 && debouncedInputs.effectiveOpen && debouncedInputs.effectiveClose
      ? {
          symbol: currentSymbol,
          volume: debouncedInputs.lots,
          side: debouncedInputs.side,
          open_price: debouncedInputs.effectiveOpen,
          close_price: debouncedInputs.effectiveClose,
        }
      : null,
  );

  // Spread in price steps (points): the gap between ask and bid divided by one step.
  // ── Derived display values ───────────────────────────────────────────────
  // Use server results where available; fall back to local meta for spread/swap
  // which aren't part of the calculator endpoints.
  const effectivePriceStep = priceStep && priceStep > 0 ? priceStep : 1 / pipMultiplier;
  const spread = liveBid !== undefined && liveAsk !== undefined && effectivePriceStep > 0
    ? Math.abs(liveAsk - liveBid) / effectivePriceStep
    : undefined;

  // Swap per day = volume times the symbol's swap for this side. It stays "not a number" (and is
  // hidden) when the server sends no swap values.
  const swapPerDay = lots > 0
    ? lots * ((side === 'buy' ? meta?.swapLong : meta?.swapShort) ?? NaN)
    : undefined;

  // Values from the server answers. Pip value can come from either answer.
  // Server values (preferred)
  const margin = marginResult?.required_margin;
  const pipValue = marginResult?.pip_value ?? profitResult?.pip_value;
  const profitLoss = profitResult?.profit;

  return (
    // The whole screen. collapsable false and onLayout tell us when the body has a size, for the
    // launch cover.
    <Screen
      collapsable={false}
      onLayout={handleLaunchBodyLayout}
      style={styles.screen}
    >
      {/* Top bar, pushed below the phone's status bar. */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 0) + 8 }]}>
        <View style={styles.headerRow}>
          {/* Back arrow: goes back to the chart. It reacts on touch-down so it feels instant. */}
          <Pressable
            onPress={() => safeRouterBack(router, '/(tabs)/chart')}
            activateOnPressIn
            hitSlop={16}
            style={styles.headerBackBtn}
          >
            <Ionicons name="arrow-back" size={24} color={isDark ? '#F8FAFC' : '#0F172A'} />
          </Pressable>

          {/* Title in the middle: "Calculator · SYMBOL". */}
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.headerTitle} numberOfLines={1} adjustsFontSizeToFit>
              {t('Calculator')} · {currentSymbol}
            </Text>
          </View>

          {/* Empty box the same size as the back arrow, so the title stays centred. */}
          <View style={styles.headerBackBtn} />
        </View>
      </View>

      {/* Scrollable body wrapped in iOS-only keyboard avoidance (AndroidKeyboardInsetHost handles Android). */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
        style={styles.keyboardAvoid}
      >
        <ScrollView
          keyboardShouldPersistTaps="always"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          canCancelContentTouches={Platform.OS === 'ios'}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
        
        {/* Segmented Control */}
        <View style={styles.segmentContainer}>
          {/* Buy button. */}
          <Pressable
            style={[styles.segmentBtn, side === 'buy' && styles.segmentBtnActive]}
            onPress={() => setSide('buy')}
          >
            <Text style={[styles.segmentText, side === 'buy' && styles.segmentTextActive]}>{t('Buy')}</Text>
          </Pressable>

          {/* Sell button. */}
          <Pressable
            style={[styles.segmentBtn, side === 'sell' && styles.segmentBtnActive]}
            onPress={() => setSide('sell')}
          >
            <Text style={[styles.segmentText, side === 'sell' && styles.segmentTextActive]}>{t('Sell')}</Text>
          </Pressable>
        </View>

        {/* Form Inputs */}
        <View style={styles.inputSection}>
          {/* Volume box with minus and plus buttons; the user can also type a number. */}
          <Text style={styles.inputLabel}>{t('Volume, lots')}</Text>
          <View style={styles.inputBox}>
            {/* Minus: one volume step down. */}
            <Pressable onPress={() => adjustLotSize(-0.01)} style={styles.stepperBtn}>
              <Ionicons name="remove" size={20} color={T.textMuted} />
            </Pressable>

            {/* The volume as typed text, with a number keyboard. */}
            <TextInput
              style={styles.textInput}
              value={lotSize}
              onChangeText={setLotSize}
              keyboardType="numeric"
            />

            {/* Plus: one volume step up. */}
            <Pressable onPress={() => adjustLotSize(0.01)} style={styles.stepperBtn}>
              <Ionicons name="add" size={20} color={T.textMuted} />
            </Pressable>
          </View>

          {/* Account leverage, shown as "1:100". Read only; a dash when unknown. */}
          <Text style={[styles.inputLabel, { marginTop: 16 }]}>{t('Leverage')}</Text>
          <View style={styles.dropdownBox}>
            <Text style={styles.dropdownText}>
              {leverage !== undefined && Number.isFinite(leverage) && leverage > 0 ? `1:${leverage}` : '—'} ({t('Account leverage')})
            </Text>
          </View>

          {/* "Open at" label with a Clear link that goes back to the market price. */}
          <View style={styles.labelRow}>
            <Text style={styles.inputLabel}>{t('Open at')}</Text>
            <Pressable onPress={() => setOpenPrice('')}>
              <Text style={styles.clearText}>{t('Clear')}</Text>
            </Pressable>
          </View>

          {/* Open price box with minus and plus. The buttons are off when the symbol has no price
              step. When empty, the box shows the current market price as a hint. */}
          <View style={styles.inputBox}>
            <Pressable style={styles.stepperBtn} onPress={() => adjustPrice('open', -1)} disabled={priceStep === undefined}
              accessibilityLabel={t('Decrease open price')}>
              <Ionicons name="remove" size={20} color={T.textMuted} />
            </Pressable>

            {/* The typed open price. */}
            <TextInput
              style={styles.textInput}
              value={openPrice}
              onChangeText={setOpenPrice}
              keyboardType="numeric"
              placeholder={liveMid ? `${t('Market price')} (${formatBackendPrice(liveMid)})` : t('Market price')}
              placeholderTextColor={T.textMuted}
            />

            {/* Plus: one price step up. */}
            <Pressable style={styles.stepperBtn} onPress={() => adjustPrice('open', 1)} disabled={priceStep === undefined}
              accessibilityLabel={t('Increase open price')}>
              <Ionicons name="add" size={20} color={T.textMuted} />
            </Pressable>
          </View>

          {/* "Close at" label with a Clear link. */}
          <View style={styles.labelRow}>
            <Text style={styles.inputLabel}>{t('Close at')}</Text>
            <Pressable onPress={() => setClosePrice('')}>
              <Text style={styles.clearText}>{t('Clear')}</Text>
            </Pressable>
          </View>

          {/* Close price box with minus and plus buttons. */}
          <View style={styles.inputBox}>
            <Pressable style={styles.stepperBtn} onPress={() => adjustPrice('close', -1)} disabled={priceStep === undefined}
              accessibilityLabel={t('Decrease close price')}>
              <Ionicons name="remove" size={20} color={T.textMuted} />
            </Pressable>

            {/* The typed close price. Empty means the market close price is used. */}
            <TextInput
              style={styles.textInput}
              value={closePrice}
              onChangeText={setClosePrice}
              keyboardType="numeric"
              placeholder="0.000"
              placeholderTextColor={T.textMuted}
            />

            {/* Plus: one price step up. */}
            <Pressable style={styles.stepperBtn} onPress={() => adjustPrice('close', 1)} disabled={priceStep === undefined}
              accessibilityLabel={t('Increase close price')}>
              <Ionicons name="add" size={20} color={T.textMuted} />
            </Pressable>
          </View>
        </View>

        {/* Results table. Each row: a label, a value and an info icon. Commission is not known yet,
            so it always shows a dash. */}

        {/* Summary Table — values from POST /api/v2/calculate/margin and /profit */}
        <View style={styles.summaryTable}>
          {[
            { key: 'Required Margin', label: t('Required Margin'), value: fmtMoney(margin, accountCurrency) },
            { key: 'Free Margin', label: t('Free Margin'), value: fmtMoney(marginResult?.free_margin, accountCurrency) },
            { key: 'Max Lots', label: t('Max Lots'), value: marginResult?.max_lots != null ? marginResult.max_lots.toFixed(2) : '—' },
            { key: 'Commission', label: t('Commission'), value: '—' },

            // The swap row only appears when the symbol has swap values.
            // Contract v3 instruments carry no swap_* fields; hide instead of '—'.
            ...(swapPerDay !== undefined && Number.isFinite(swapPerDay)
              ? [{ key: 'Swap / day', label: t('Swap / day'), value: fmtMoney(swapPerDay, swapCurrency) }]
              : []),
            { key: 'Spread', label: t('Spread'), value: spread !== undefined ? `${spread.toFixed(1)} ${t('pts')}` : '—' },
            { key: 'Pip Value', label: t('Pip Value'), value: fmtPipValue(pipValue, accountCurrency) },
            { key: 'P/L', label: t('P/L'), value: fmtMoney(profitLoss, accountCurrency) },

          // Draw each result row, with a thin line between rows.
          ].map((item, i, arr) => (
            <React.Fragment key={item.key}>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>{item.label}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {/* P/L is green for profit and red for loss. */}
                  <Text style={[
                    styles.summaryValue,
                    item.key === 'P/L' && profitLoss !== undefined
                      ? { color: profitLoss >= 0 ? T.trading.buy.primary : T.trading.sell.primary, fontWeight: FONT_WEIGHT.uiSemibold }
                      : {},
                  ]}>
                    {/* While the server is still calculating, show "…" instead of a dash. */}
                    {item.key !== 'Commission' && (marginFetching || profitFetching) && item.value === '—' ? '…' : item.value}
                  </Text>
                  <Ionicons name="information-circle-outline" size={20} color={T.textMuted} />
                </View>
              </View>
              {i < arr.length - 1 && <View style={styles.separator} />}
            </React.Fragment>
          ))}
        </View>

        {/* Note at the bottom: these are previews; the real values are set when the order is
            filled. */}

        {/* Footer Warning */}
        <View style={styles.footerWarning}>
          <Ionicons name="information-circle-outline" size={24} color={isDark ? T.text : '#000'} style={{ marginTop: 2 }} />
          <Text style={styles.footerWarningText}>
            {t('Live preview only. Real margin, swap and P/L are set when your order is filled.')}
          </Text>
        </View>

        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

// Styles for the screen. Colors depend on the theme and dark mode.
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // Screen background and the top bar with its thin bottom line.
    screen: {
      backgroundColor: T.bg,
    },

    keyboardAvoid: {
      flex: 1,
    },

    header: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3E8F0',
      backgroundColor: T.bg,
    },

    // Top bar row, the square back button area, and the centred title.
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    // Square tap area for the back arrow (also used for the empty spacer).
    headerBackBtn: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Title area in the middle, and the title text.
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
    },

    headerTitle: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.3,
    },

    // Space inside the scroll area.
    scrollContent: {
      padding: 16,
      paddingBottom: 40,
    },

    // Buy / Sell switch: its frame, each half, and the chosen half.
    segmentContainer: {
      flexDirection: 'row',
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderRadius: 8,
      padding: 2,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
      marginBottom: 20,
    },

    // Each half of the switch takes half the width.
    segmentBtn: {
      flex: 1,
      paddingVertical: 10,
      alignItems: 'center',
      borderRadius: 6,
    },

    // The chosen half gets a slightly different background.
    segmentBtnActive: {
      backgroundColor: isDark ? '#2C2C2E' : '#F1F5F9', // subtle background for active
    },

    // Switch text: grey normally, darker and bolder when chosen.
    segmentText: {
      fontSize: FONT_SIZE.lg,
      color: T.textMuted,
      fontWeight: FONT_WEIGHT.medium,
    },

    segmentTextActive: {
      color: T.text,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // The input area, the label row with the Clear link, and the labels.
    inputSection: {
      marginBottom: 24,
    },

    // Label on the left, Clear link on the right.
    labelRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 16,
      marginBottom: 8,
    },

    // Small grey label above each input.
    inputLabel: {
      fontSize: FONT_SIZE.base,
      color: isDark ? '#94A3B8' : '#334155',
      marginBottom: 8,
    },

    // "Clear" link text.
    clearText: {
      fontSize: FONT_SIZE.base,
      color: T.trading.buy.primary,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Box around an input with its minus and plus buttons.
    inputBox: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0',
      borderRadius: 8,
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      overflow: 'hidden',
    },

    // Minus / plus button area, and the number text in the middle.
    stepperBtn: {
      padding: 14,
      justifyContent: 'center',
      alignItems: 'center',
    },

    // The number text in the middle of an input box.
    textInput: {
      flex: 1,
      textAlign: 'center',
      fontSize: FONT_SIZE.xl,
      color: T.text,
      paddingVertical: 14,
    },

    // Box that shows the leverage.
    dropdownBox: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0',
      borderRadius: 8,
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      paddingVertical: 14,
      paddingHorizontal: 16,
    },

    // Leverage text.
    dropdownText: {
      fontSize: FONT_SIZE.xl,
      color: T.text,
    },

    // Results table, one row, and the label and value texts.
    summaryTable: {
      backgroundColor: isDark ? '#1E1E1E' : '#F8FAFC',
      borderRadius: 12,
      padding: 16,
      marginBottom: 24,
    },

    // One result row: label left, value right.
    summaryRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 12,
    },

    // Result label and value texts.
    summaryLabel: {
      fontSize: FONT_SIZE.lg,
      color: T.text,
      fontWeight: FONT_WEIGHT.regular,
    },

    summaryValue: {
      fontSize: FONT_SIZE.lg,
      color: T.textMuted,
      fontWeight: FONT_WEIGHT.medium,
    },

    // Thin line between result rows.
    separator: {
      height: 1,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
    },

    // Grey note box at the bottom and its text.
    footerWarning: {
      flexDirection: 'row',
      backgroundColor: isDark ? '#1E1E1E' : '#F1F5F9',
      padding: 16,
      borderRadius: 12,
      alignItems: 'flex-start',
      gap: 12,
    },

    // Note text; it takes the rest of the row and wraps.
    footerWarningText: {
      flex: 1,
      fontSize: FONT_SIZE.base,
      color: isDark ? '#94A3B8' : '#334155',
      lineHeight: 20,
    },
  });
}
