import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { splitFormattedChartTradePrice } from '../../chart/components/ChartTradeButtonsFeature/pricePresentation';
import {
  baseStyles,
  darkStyles,
  lightStyles,
  textBaseStyles,
} from '../../chart/components/ChartTradeButtonsFeature/styles';
import { FONT_SIZE, FONT_WEIGHT, TEXT_METRICS } from '../../../ui/theme/typography';
import { isReplayTradingEnabled } from '../flags';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import { REPLAY_BACKDROP_ENTER_DURATION_MS, useReplayPresenceAnimation } from '../replayMotion';
import { getReplayPalette } from '../replayTheme';
import type { ReplayPriceQuote } from '../types';
import { useReplayStore } from '../useReplayStore';

export interface ReplayQuickTradeOverlayProps {
  panelId: string;
  /** Which chart slot this inline Buy/Sell bar occupies (`bottom` default above menubar, or `top`). */
  placement?: 'top' | 'bottom';
  /** Chart symbol decimal places fallback while replay snapshot is initializing. */
  displayDecimals?: number;
  /** Last known chart Bid fallback so price tiles stay populated during start-bar selection. */
  fallbackBid?: number | null;
  /** Last known chart Ask fallback so price tiles stay populated during start-bar selection. */
  fallbackAsk?: number | null;
  /** Exact Chart BUY tile color matching live ChartTradeButtons. */
  buyColor?: string;
  /** Exact Chart SELL tile color matching live ChartTradeButtons. */
  sellColor?: string;
}

function getStepPrecision(step: number): number {
  const s = step.toString();
  const dot = s.indexOf('.');
  return dot >= 0 ? Math.min(4, s.length - dot - 1) : 0;
}

const IS_IOS = Platform.OS === 'ios';

const ReplayPriceText = React.memo(function ReplayPriceText({ text }: { text: string }) {
  const parts = splitFormattedChartTradePrice(text);
  return (
    <Text
      style={[baseStyles.actionBtnPriceText, IS_IOS && styles.iosActionBtnPriceText]}
      numberOfLines={1}
      adjustsFontSizeToFit={!IS_IOS || text.length > 7}
    >
      {parts.leading}
      {parts.trailing ? (
        <Text style={baseStyles.actionBtnPriceTrailingText}>{parts.trailing}</Text>
      ) : null}
    </Text>
  );
});

/**
 * Native-parity inline Buy/Sell quick-trade bar for Bar Replay.
 *
 * Mounts in the EXACT same Top or Bottom slot where `ChartTradeInlineFooter` lives
 * during live mode (`[SELL bid] [▾ lot ▴] [BUY ask]`, identical 40dp height, big
 * trailing pip digits, and theme colors), while routing 100% of orders strictly to
 * the in-memory `simPlaceMarketOrder` engine (Tier-1 live-order guard active).
 *
 * Performance:
 * - Throttles high-speed quote text repaints (>= 5x) to ~12fps while execution
 *   always reads the exact live simulated quote from `useReplayStore.getState()`.
 */
export const ReplayQuickTradeOverlay: React.FC<ReplayQuickTradeOverlayProps> = React.memo(({
  panelId,
  placement = 'bottom',
  displayDecimals,
  fallbackBid = null,
  fallbackAsk = null,
  buyColor,
  sellColor,
}) => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);
  const themeStyles = isDark ? darkStyles : lightStyles;
  const insets = useSafeAreaInsets();

  const wrapperRef = useRef<View>(null);
  const lotInputFocusedRef = useRef(false);
  const iosKeyboardLiftRef = useRef(0);
  const iosKeyboardMetricsRef = useRef<{ screenY: number | null; height: number }>({
    screenY: null,
    height: 0,
  });
  const [iosKeyboardLift, setIosKeyboardLift] = useState(0);

  const activePanelId = useReplayStore((s) => s.activePanelId);
  const status = useReplayStore((s) => s.status);
  const simSymbolSnapshot = useReplayStore((s) => s.simSymbolSnapshot);
  const simPlaceMarketOrder = useReplayStore((s) => s.simPlaceMarketOrder);

  const minVol = simSymbolSnapshot?.minVolume ?? 0.01;
  const maxVol = simSymbolSnapshot?.maxVolume;
  const stepVol = simSymbolSnapshot?.volumeStep ?? 0.01;
  const digits = simSymbolSnapshot?.digits ?? displayDecimals ?? 5;
  const precision = getStepPrecision(stepVol);

  const [displayQuote, setDisplayQuote] = useState<ReplayPriceQuote | null>(
    () => useReplayStore.getState().simQuote,
  );
  const [lotText, setLotText] = useState(() => minVol.toFixed(precision));
  const [flashSide, setFlashSide] = useState<'BUY' | 'SELL' | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) {
        clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    },
    [],
  );

  // Throttled imperative quote subscription (instant when paused/slow, <=12fps at >=5x speed)
  useEffect(() => {
    let lastEmitMs = 0;
    let pendingTimer: ReturnType<typeof setTimeout> | null = null;
    let lastFormatted = '';

    const pushQuote = (quote: ReplayPriceQuote | null) => {
      const sig = quote ? `${quote.bid.toFixed(digits)}|${quote.ask.toFixed(digits)}` : '';
      if (sig === lastFormatted) return;
      lastFormatted = sig;
      lastEmitMs = Date.now();
      setDisplayQuote(quote);
    };

    pushQuote(useReplayStore.getState().simQuote);

    const unsub = useReplayStore.subscribe((state) => {
      if (state.activePanelId !== panelId || state.status === 'idle') return;
      const q = state.simQuote;
      const throttleMs = state.status === 'playing' && state.speed >= 5 ? 85 : 0;
      const elapsed = Date.now() - lastEmitMs;

      if (throttleMs === 0 || elapsed >= throttleMs) {
        if (pendingTimer !== null) {
          clearTimeout(pendingTimer);
          pendingTimer = null;
        }
        pushQuote(q);
      } else if (pendingTimer === null) {
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          pushQuote(useReplayStore.getState().simQuote);
        }, throttleMs - elapsed);
      }
    });

    return () => {
      unsub();
      if (pendingTimer !== null) {
        clearTimeout(pendingTimer);
      }
    };
  }, [panelId, digits]);

  const prevSymbolRef = React.useRef<string | undefined>(simSymbolSnapshot?.symbol);
  useEffect(() => {
    const nextSymbol = simSymbolSnapshot?.symbol;
    const symbolChanged = prevSymbolRef.current !== undefined && nextSymbol !== undefined && prevSymbolRef.current !== nextSymbol;
    prevSymbolRef.current = nextSymbol;
    setLotText((current) => {
      if (symbolChanged) {
        return minVol.toFixed(precision);
      }
      const parsed = Number(current.replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        return minVol.toFixed(precision);
      }
      let clamped = parsed;
      if (clamped < minVol) clamped = minVol;
      if (maxVol !== undefined && clamped > maxVol) clamped = maxVol;
      return Math.abs(clamped - parsed) > 1e-9 ? clamped.toFixed(precision) : current;
    });
  }, [maxVol, minVol, precision, simSymbolSnapshot?.symbol]);

  useEffect(() => {
    if (!rejection) return;
    const timer = setTimeout(() => setRejection(null), 3200);
    return () => clearTimeout(timer);
  }, [rejection]);

  const applyIosKeyboardLift = useCallback((nextLift: number) => {
    const safeLift = Number.isFinite(nextLift) && nextLift > 0 ? Math.round(nextLift) : 0;
    if (iosKeyboardLiftRef.current === safeLift) return;
    iosKeyboardLiftRef.current = safeLift;
    setIosKeyboardLift(safeLift);
  }, []);

  const syncIosKeyboardLift = useCallback(() => {
    if (Platform.OS !== 'ios' || placement !== 'bottom') return;
    const { screenY, height } = iosKeyboardMetricsRef.current;
    if (!lotInputFocusedRef.current || height <= 0) {
      applyIosKeyboardLift(0);
      return;
    }
    const fallbackLift = Math.max(0, height - insets.bottom);
    const node = wrapperRef.current;
    if (node && typeof node.measureInWindow === 'function' && screenY !== null && screenY > 0) {
      node.measureInWindow((_x, y, _w, h) => {
        if (!lotInputFocusedRef.current || iosKeyboardMetricsRef.current.height <= 0) {
          applyIosKeyboardLift(0);
          return;
        }
        if (Number.isFinite(y) && Number.isFinite(h) && h > 0) {
          const restingBottomY = y + h + iosKeyboardLiftRef.current;
          applyIosKeyboardLift(Math.max(0, restingBottomY - screenY));
        } else {
          applyIosKeyboardLift(fallbackLift);
        }
      });
      return;
    }
    applyIosKeyboardLift(fallbackLift);
  }, [applyIosKeyboardLift, insets.bottom, placement]);

  useEffect(() => {
    if (Platform.OS !== 'ios' || placement !== 'bottom') {
      applyIosKeyboardLift(0);
      return undefined;
    }
    const handleShow = (event: { endCoordinates?: { screenY?: number; height?: number } }) => {
      const h = event?.endCoordinates?.height ?? 0;
      const sy = event?.endCoordinates?.screenY;
      iosKeyboardMetricsRef.current = {
        screenY: typeof sy === 'number' && Number.isFinite(sy) ? sy : null,
        height: Number.isFinite(h) && h > 0 ? h : 0,
      };
      syncIosKeyboardLift();
    };
    const handleHide = () => {
      iosKeyboardMetricsRef.current = { screenY: null, height: 0 };
      applyIosKeyboardLift(0);
    };
    const willShow = Keyboard.addListener('keyboardWillShow', handleShow);
    const didShow = Keyboard.addListener('keyboardDidShow', handleShow);
    const willHide = Keyboard.addListener('keyboardWillHide', handleHide);
    const didHide = Keyboard.addListener('keyboardDidHide', handleHide);
    return () => {
      willShow.remove();
      didShow.remove();
      willHide.remove();
      didHide.remove();
    };
  }, [applyIosKeyboardLift, placement, syncIosKeyboardLift]);

  const handleLotFocus = useCallback(() => {
    if (Platform.OS !== 'ios' || placement !== 'bottom') return;
    lotInputFocusedRef.current = true;
    if (iosKeyboardMetricsRef.current.height > 0) {
      syncIosKeyboardLift();
    }
  }, [placement, syncIosKeyboardLift]);

  const handleLotBlur = useCallback(() => {
    lotInputFocusedRef.current = false;
    applyIosKeyboardLift(0);
  }, [applyIosKeyboardLift]);

  const isOverlayVisible = isReplayTradingEnabled() && activePanelId === panelId && status !== 'idle';
  const { progress: enterProgress } = useReplayPresenceAnimation(isOverlayVisible, {
    enterDurationMs: REPLAY_BACKDROP_ENTER_DURATION_MS,
  });

  if (!isOverlayVisible) return null;

  const isSelecting = status === 'selecting';
  const parsedLot = Number(lotText.replace(',', '.'));
  const lotValid =
    Number.isFinite(parsedLot) &&
    parsedLot >= minVol - 1e-9 &&
    (maxVol === undefined || parsedLot <= maxVol + 1e-9);

  const canStepDown = Number.isFinite(parsedLot) ? parsedLot > minVol + 1e-9 : false;
  const canStepUp = maxVol === undefined || !Number.isFinite(parsedLot) || parsedLot < maxVol - 1e-9;

  const effectiveBid =
    displayQuote?.bid ?? (typeof fallbackBid === 'number' && Number.isFinite(fallbackBid) ? fallbackBid : null);
  const effectiveAsk =
    displayQuote?.ask ?? (typeof fallbackAsk === 'number' && Number.isFinite(fallbackAsk) ? fallbackAsk : null);

  const bidDisplay = effectiveBid !== null ? effectiveBid.toFixed(digits) : '--';
  const askDisplay = effectiveAsk !== null ? effectiveAsk.toFixed(digits) : '--';

  const stepLot = (delta: number) => {
    triggerReplayHapticSelection();
    const base = Number.isFinite(parsedLot) && parsedLot > 0 ? parsedLot : minVol;
    let next = Number((base + delta * stepVol).toFixed(precision));
    if (next < minVol) next = minVol;
    if (maxVol !== undefined && next > maxVol) next = maxVol;
    setLotText(next.toFixed(precision));
    setRejection(null);
  };

  const handleOrder = (side: 'BUY' | 'SELL') => {
    if (isSelecting) {
      triggerReplayHapticSelection();
      setRejection('Select a starting bar on the chart first');
      return;
    }
    const liveSimQuote = useReplayStore.getState().simQuote;
    if (!liveSimQuote) {
      setRejection('Waiting for replay quote…');
      return;
    }
    if (!lotValid) {
      setRejection(`Volume must be >= ${minVol}${maxVol !== undefined ? ` and <= ${maxVol}` : ''}`);
      return;
    }

    triggerReplayHapticImpact('medium');
    setFlashSide(side);
    if (flashTimerRef.current !== null) {
      clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = setTimeout(() => {
      flashTimerRef.current = null;
      setFlashSide(null);
    }, 150);

    const res = simPlaceMarketOrder({ side, volume: parsedLot });
    if (!res.ok) {
      setRejection(res.error);
    } else {
      setRejection(null);
    }
  };

  const resolvedSellBg =
    flashSide === 'SELL' ? palette.sellPressed : sellColor || palette.sell;
  const resolvedBuyBg =
    flashSide === 'BUY' ? palette.buyPressed : buyColor || palette.buy;
  const lotBg = isDark ? palette.dockBg : '#FFFFFF';
  const lotBorder = isDark ? palette.border : '#CBD5E1';
  const rowBorder = IS_IOS ? palette.border : isDark ? palette.border : '#9E9E9E';

  return (
    <View
      ref={wrapperRef}
      style={[
        styles.wrapper,
        {
          paddingLeft: (IS_IOS ? 12 : 0) + insets.left,
          paddingRight: (IS_IOS ? 12 : 0) + insets.right,
        },
        IS_IOS && [
          placement === 'top' ? styles.iosWrapperTop : styles.iosWrapperBottom,
          { backgroundColor: palette.dockBg },
        ],
        iosKeyboardLift > 0 && { transform: [{ translateY: -iosKeyboardLift }] },
      ]}
    >
      <Animated.View
        needsOffscreenAlphaCompositing={false}
        style={[
          baseStyles.tradeControlsRow,
          IS_IOS && styles.iosTradeRow,
          { borderColor: rowBorder, backgroundColor: lotBg, opacity: enterProgress },
        ]}
      >
        {/* SELL Tile */}
        <View style={[baseStyles.actionButtonSlot, IS_IOS && styles.iosActionSlot]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sell Market"
            onPress={() => handleOrder('SELL')}
            style={[
              baseStyles.actionBtn,
              IS_IOS && styles.iosActionBtn,
              {
                backgroundColor: resolvedSellBg,
                borderColor: resolvedSellBg,
                opacity: !lotValid ? 0.72 : isSelecting ? 0.85 : 1,
              },
            ]}
          >
            <View style={[baseStyles.actionBtnHeader, IS_IOS && styles.iosActionBtnHeader]}>
              <Text style={baseStyles.actionBtnLabelTitle}>SELL</Text>
            </View>
            <ReplayPriceText text={bidDisplay} />
          </Pressable>
        </View>

        {/* Native-Parity Center Lot Stepper */}
        <View style={[baseStyles.actionLotSlot, IS_IOS && styles.iosLotSlot, { backgroundColor: lotBg }]}>
          <View
            style={[
              baseStyles.actionLotControl,
              IS_IOS && styles.iosLotControl,
              {
                backgroundColor: lotBg,
                borderColor: lotValid ? lotBorder : palette.loss,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Decrease lot size"
              disabled={!canStepDown}
              onPress={() => stepLot(-1)}
              style={[
                baseStyles.actionLotAdjustButton,
                !canStepDown && baseStyles.actionLotAdjustButtonDisabled,
              ]}
            >
              <Ionicons
                name="chevron-down"
                size={16}
                color={
                  canStepDown
                    ? themeStyles.actionLotAdjustIcon.color
                    : themeStyles.actionLotAdjustIconDisabled.color
                }
              />
            </Pressable>

            <View style={baseStyles.actionLotInputWrap}>
              <TextInput
                value={lotText}
                onChangeText={(txt) => {
                  setLotText(txt);
                  setRejection(null);
                }}
                onFocus={handleLotFocus}
                onBlur={handleLotBlur}
                keyboardType="decimal-pad"
                selectTextOnFocus
                style={[
                  textBaseStyles.actionLotInput,
                  { color: lotValid ? palette.textPrimary : palette.loss },
                ]}
                accessibilityLabel="Order volume"
              />
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Increase lot size"
              disabled={!canStepUp}
              onPress={() => stepLot(1)}
              style={[
                baseStyles.actionLotAdjustButton,
                !canStepUp && baseStyles.actionLotAdjustButtonDisabled,
              ]}
            >
              <Ionicons
                name="chevron-up"
                size={16}
                color={
                  canStepUp
                    ? themeStyles.actionLotAdjustIcon.color
                    : themeStyles.actionLotAdjustIconDisabled.color
                }
              />
            </Pressable>
          </View>
        </View>

        {/* BUY Tile */}
        <View style={[baseStyles.actionButtonSlot, IS_IOS && styles.iosActionSlot]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Buy Market"
            onPress={() => handleOrder('BUY')}
            style={[
              baseStyles.actionBtn,
              IS_IOS && styles.iosActionBtn,
              {
                backgroundColor: resolvedBuyBg,
                borderColor: resolvedBuyBg,
                opacity: !lotValid ? 0.72 : isSelecting ? 0.85 : 1,
              },
            ]}
          >
            <View style={[baseStyles.actionBtnHeader, IS_IOS && styles.iosActionBtnHeader]}>
              <Text style={baseStyles.actionBtnLabelTitle}>BUY</Text>
            </View>
            <ReplayPriceText text={askDisplay} />
          </Pressable>
        </View>
      </Animated.View>

      {rejection ? (
        <Pressable
          onPress={() => setRejection(null)}
          style={[
            styles.rejectionBanner,
            IS_IOS && styles.iosRejectionBanner,
            placement === 'bottom' ? styles.rejectionBannerAbove : styles.rejectionBannerBelow,
            {
              backgroundColor: palette.sheetBg,
              borderColor: palette.border,
            },
          ]}
        >
          <Ionicons
            name="information-circle"
            size={14}
            color={isSelecting ? palette.accent : palette.loss}
          />
          <Text style={[styles.rejectionText, { color: palette.textPrimary }]} numberOfLines={2}>
            {rejection}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    position: 'relative',
    zIndex: 30,
  },
  iosWrapper: {
    paddingHorizontal: 12,
  },
  iosWrapperBottom: {
    paddingTop: 6,
    paddingBottom: 4,
  },
  iosWrapperTop: {
    paddingTop: 5,
    paddingBottom: 5,
  },
  iosTradeRow: {
    minHeight: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  iosActionSlot: {
    height: 44,
  },
  iosActionBtn: {
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 0,
  },
  iosActionBtnHeader: {
    top: 3,
    left: 8,
  },
  iosActionBtnPriceText: {
    marginTop: 5,
  },
  iosLotSlot: {
    width: 124,
    minWidth: 116,
    maxWidth: 136,
    height: 44,
  },
  iosLotControl: {
    borderTopWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  rejectionBanner: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 40,
  },
  iosRejectionBanner: {
    left: 12,
    right: 12,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  rejectionBannerAbove: {
    bottom: '100%',
  },
  rejectionBannerBelow: {
    top: '100%',
  },
  rejectionText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
});
