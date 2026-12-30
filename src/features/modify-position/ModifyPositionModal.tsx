// Modify Position / Modify Pending Order modal sheet.
// This file owns the dialog draft state: it is keyed per ticket so live ticks
// and profit updates never reset what the user typed, and it renders the
// executive header, position summary hero, live quote deck, and controlled form.

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';

import { getCachedInstrumentMeta, type InstrumentMetaDTO } from '../../api/instrumentMeta';
import { fetchInstrumentMeta } from '../../api/instruments';
import { normalizeSymbol } from '../../domain/symbols';
import { useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import { FastPressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { captureActiveBrokerSession, subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { useLiveAccountState } from '../../state/liveAccountState';
import { usePositionsState } from '../../state/positionsState';
import { useTradingState } from '../../state/tradingState';
import { useIsDarkTheme } from '../../state/themeMode';
import { getModifyPositionPalette } from './theme';
import { ModifyPositionForm } from './ModifyPositionForm';
import { PositionContextStrip } from './PositionContextStrip';
import {
  computePresetProtectionPrice,
  computeProtectionImpact,
  computeRiskRewardRatio,
  formatConciseViolationHint,
} from './utils/protectionMetrics';
import { LiveQuoteStrip } from './LiveQuoteStrip';
import {
  formatPriceWithDigits,
  normalizeBrokerDigits,
  normalizePositiveFinite,
  parseProtectionInput,
  pendingOrderPriceViolation,
  pendingProtectionViolation,
  pointsToPrice,
  priceToPoints,
  protectionLevelViolation,
  readTradeValidationQuote,
} from './utils/protectionMath';
import {
  computeVolumeDelta,
  formatContractVolumeChip,
  formatTradeVolume,
  normalizeTradeVolumeInput,
  resolveTradeVolumeConstraints,
  sanitizeVolumeDraft,
  stepTradeVolume,
  validateCloseVolume,
  validateModifyVolume,
} from './utils/tradeVolume';
import {
  executeCancelPendingOrderSubmit,
  executeCancelProtectionLevelSubmit,
  executeClosePositionSubmit,
  executeMarketOrderFromDialog,
  executeModifyPendingOrderSubmit,
  executeModifyPositionSubmit,
  formatPendingOrderTypeLabel,
  type SubmissionOutcome,
} from './utils/modifyPositionSubmission';
import {
  captureDialogSessionSnapshot,
  createProductionModifyPositionDeps,
  isDialogSessionSnapshotCurrent,
  type DialogSessionSnapshot,
} from './utils/modifyPositionRuntimeDeps';
import { triggerLightHaptic } from './utils/hapticsAndSound';
import { formatSymbolWithDescription } from './utils/symbolDescription';
import type {
  ModifyPositionDialogMode,
  ModifyPositionModalKind,
  ModifyPositionModalProps,
  ModifyPositionTarget,
  PendingExpiryMode,
  SavedPositionLevels,
} from './types';

// Builds the stable per-ticket dialog key. A new key remounts the dialog
// content with fresh drafts; the same key keeps drafts across live updates.
export function buildModifyDialogKey(
  kind: ModifyPositionModalKind,
  position: Pick<ModifyPositionTarget, 'id' | 'symbol'>,
  initialMode: ModifyPositionDialogMode,
): string {
  return `${kind}:${position.id}:${position.symbol.trim().toUpperCase()}:${initialMode}`;
}

// Parses the broker catalog stops level (sent as text) into a safe number.
function parseStopsLevel(value: string | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

// Converts a stored expiry into milliseconds for the date picker.
function expiryToMs(expiry: number | null | undefined): number | null {
  if (expiry === null || expiry === undefined || !(expiry > 0)) {
    return null;
  }
  // Seconds since epoch are near 1e9; anything far larger is already in ms.
  return expiry > 100_000_000_000 ? expiry : expiry * 1000;
}

// Computes the phone layout for a given window size and safe-area insets.
// The chart shrinks on short screens so the form and the pinned action
// dock always fit above the bottom edge, whatever the device size.
export function computeModifyPositionPhoneLayout(windowHeight: number, topInset: number, bottomInset: number) {
  const usableHeight = Math.max(460, windowHeight - Math.max(0, topInset) - Math.max(0, bottomInset));
  const isCompactPhone = usableHeight < 760;
  const isVeryShortPhone = usableHeight < 650;
  const reservedFormAndFooter = isCompactPhone ? 476 : 512;
  const minChartHeight = isVeryShortPhone ? 124 : 140;
  const maxChartHeight = isCompactPhone ? 220 : 248;
  const chartHeight = Math.round(
    Math.max(minChartHeight, Math.min(maxChartHeight, usableHeight - reservedFormAndFooter)),
  );
  const footerBottomPadding = Math.max(Math.max(0, bottomInset), isCompactPhone ? 10 : 14);
  return { usableHeight, isCompactPhone, isVeryShortPhone, chartHeight, footerBottomPadding };
}

// Props for the keyed inner content that owns every draft field.
interface ModifyPositionDialogContentProps {
  dialogKey: string;
  kind: ModifyPositionModalKind;
  initialMode: ModifyPositionDialogMode;
  position: ModifyPositionTarget;
  active: boolean;
  sessionScope?: string;
  initialFocusProtection?: 'sl' | 'tp' | null;
  rootTopInset?: number;
  rootBottomInset?: number;
  onClose: ModifyPositionModalProps['onClose'];
  onClosePosition?: ModifyPositionModalProps['onClosePosition'];
}

// Inner sheet content. Mounted with a per-ticket key, so its state is the
// single owner of volume, protection, comment, and pending-order drafts.
function ModifyPositionDialogContent({
  dialogKey,
  kind,
  initialMode,
  position,
  active,
  sessionScope,
  initialFocusProtection,
  rootTopInset = 0,
  rootBottomInset = 0,
  onClose,
  onClosePosition,
}: ModifyPositionDialogContentProps) {
  const isDark = useIsDarkTheme();
  const palette = useMemo(() => getModifyPositionPalette(isDark), [isDark]);
  const plainBg = isDark ? palette.sheetBg : '#FFFFFF';
  const { width, height: windowHeight } = useWindowDimensions();
  const modalInsets = useSafeAreaInsets();
  const effectiveTopInset = Math.max(modalInsets.top, rootTopInset);
  const effectiveBottomInset = Math.max(modalInsets.bottom, rootBottomInset);
  const isTabletLayout = width >= 768;
  const phoneLayout = useMemo(
    () => computeModifyPositionPhoneLayout(windowHeight, effectiveTopInset, effectiveBottomInset),
    [windowHeight, effectiveTopInset, effectiveBottomInset],
  );

  // The query client is optional here; history refresh simply no-ops without it.
  let queryClient: QueryClient | null = null;
  try {
    queryClient = useQueryClient();
  } catch {
    queryClient = null;
  }

  // Broker catalog metadata: cached first, fetched in the background if missing.
  const [catalogMeta, setCatalogMeta] = useState<InstrumentMetaDTO | undefined>(() =>
    getCachedInstrumentMeta(position.symbol),
  );

  // Session captured when the dialog opened; every submit re-checks it.
  const capturedSessionRef = useRef<DialogSessionSnapshot & { explicitScope: string | null }>({
    ...captureDialogSessionSnapshot(),
    explicitScope: sessionScope ?? null,
  });

  const isSessionCurrent = useCallback((): boolean => {
    const captured = capturedSessionRef.current;
    if (!isDialogSessionSnapshotCurrent(captured)) {
      return false;
    }
    if (captured.explicitScope) {
      return captureActiveBrokerSession()?.session.cacheNamespace === captured.explicitScope;
    }
    return true;
  }, []);

  const submissionDeps = useMemo(
    () => createProductionModifyPositionDeps({ isSessionCurrent, queryClient }),
    [isSessionCurrent, queryClient],
  );

  // Live quote at a 150ms cadence for live SL/TP tracking and wrong-side validation.
  // LiveQuoteStrip (80ms) subscribes on its own so the parent modal stays quiet in
  // close mode and avoids redundant form re-renders.
  const [mode, setMode] = useState<ModifyPositionDialogMode>(initialMode);
  const parentQuoteActive = active && !(kind === 'position' && mode === 'close');
  const quoteSnap = useLiveQuoteSnapshot(position.symbol, parentQuoteActive, 150);
  const effectiveQuoteSnap =
    quoteSnap ?? useTradingState.getState().quotes[normalizeSymbol(position.symbol)];

  const [freshnessTick, setFreshnessTick] = useState(0);

  const liveValidationQuote = useMemo(
    () => readTradeValidationQuote(effectiveQuoteSnap, Date.now()),
    // Re-evaluate when quote snapshot updates or on foreground resume.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectiveQuoteSnap, freshnessTick],
  );
  const hasRawTick = Boolean(
    effectiveQuoteSnap && ((effectiveQuoteSnap.bid ?? 0) > 0 || (effectiveQuoteSnap.ask ?? 0) > 0),
  );
  const hasProtectionReference =
    kind === 'pending-order' ? true : hasRawTick || position.openPrice > 0;

  // Broker precision and contract rules. Digits come only from the broker
  // payload carried on the target or the catalog; never guessed per symbol.
  const digits = normalizeBrokerDigits(position.digits ?? catalogMeta?.digits);
  const displayDigits = digits ?? normalizeBrokerDigits(effectiveQuoteSnap?.digits);
  const rawLiveReferencePrice =
    position.side === 'BUY'
      ? (effectiveQuoteSnap?.bid ?? 0)
      : (effectiveQuoteSnap?.ask ?? 0);
  const liveReferencePrice =
    Number.isFinite(rawLiveReferencePrice) && rawLiveReferencePrice > 0
      ? rawLiveReferencePrice
      : null;
  const tickSize = normalizePositiveFinite(position.tickSize ?? catalogMeta?.tickSize);
  const stopsLevel =
    position.stopsLevel ?? parseStopsLevel(catalogMeta?.stopsLevel);
  const contractSize = normalizePositiveFinite(position.contractSize ?? catalogMeta?.contractSize);
  const contractUnit = position.contractUnit ?? null;
  const description = position.description ?? catalogMeta?.name ?? null;

  const initialVolumeConstraints = useMemo(
    () =>
      resolveTradeVolumeConstraints({
        positionVolume: position.volume,
        isCloseMode: initialMode === 'close',
        positionVolumeStep: position.volumeStep ?? null,
        catalogVolumeStep: catalogMeta?.stepVolume ?? null,
        catalogMinVolume:
          (catalogMeta?.minVolume && catalogMeta.minVolume > 0 ? catalogMeta.minVolume : position.minVolume) ?? null,
        catalogMaxVolume:
          (catalogMeta?.maxVolume && catalogMeta.maxVolume > 0 ? catalogMeta.maxVolume : position.maxVolume) ?? null,
      }),
    // Only the mount-time precision seeds the first volume draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Draft fields. Protection drafts start unset (null) so unset
  // open-position SL/TP can continuously display the live market price
  // until the user edits or steps them, without touching already-saved levels.
  const [volumeInput, setVolumeInput] = useState<string>(() =>
    formatTradeVolume(position.volume, initialVolumeConstraints.precision),
  );
  const [commentInput, setCommentInput] = useState<string>(() =>
    (position.comment ?? '').trim().slice(0, 31),
  );
  const [slDraft, setSlDraft] = useState<string | null>(null);
  const [tpDraft, setTpDraft] = useState<string | null>(null);
  const [pendingPriceInput, setPendingPriceInput] = useState<string>(() =>
    position.openPrice > 0 ? formatPriceWithDigits(position.openPrice, digits) : '',
  );
  const [pendingLimitPriceInput, setPendingLimitPriceInput] = useState<string>(() =>
    position.limitPrice && position.limitPrice > 0
      ? formatPriceWithDigits(position.limitPrice, digits)
      : '',
  );
  const [expiryMode, setExpiryMode] = useState<PendingExpiryMode>(
    () => position.timeInForce ?? 'GTC',
  );
  const [expiryDateMs, setExpiryDateMs] = useState<number | null>(() =>
    expiryToMs(position.expiry),
  );

  const lastSlLivePriceRef = useRef<number | null>(
    kind === 'position' && position.sl === 0 ? liveReferencePrice : null,
  );
  const lastTpLivePriceRef = useRef<number | null>(
    kind === 'position' && position.tp === 0 ? liveReferencePrice : null,
  );
  const [slFocused, setSlFocused] = useState(false);
  const [tpFocused, setTpFocused] = useState(false);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savedLevelsVersion, setSavedLevelsVersion] = useState(0);
  void dialogKey;
  void savedLevelsVersion;

  const initialLevelsRef = useRef<SavedPositionLevels>({
    sl: position.sl,
    tp: position.tp,
    comment: (position.comment ?? '').trim().slice(0, 31),
  });
  const initialExpiryModeRef = useRef<PendingExpiryMode>(position.timeInForce ?? 'GTC');
  const initialExpirySecondsRef = useRef<number | null>(position.expiry ?? null);
  const initialExpiryDateMsRef = useRef<number | null>(expiryToMs(position.expiry));
  const autoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear any pending auto-close when the sheet unmounts.
  useEffect(() => {
    return () => {
      if (autoCloseTimerRef.current) {
        clearTimeout(autoCloseTimerRef.current);
        autoCloseTimerRef.current = null;
      }
    };
  }, []);

  // Fetch missing broker metadata in the background; never resets drafts.
  useEffect(() => {
    if (catalogMeta) {
      return undefined;
    }
    const cacheNamespace =
      sessionScope ??
      captureActiveBrokerSession()?.session.cacheNamespace ??
      capturedSessionRef.current.sessionScope;
    if (!cacheNamespace) {
      return undefined;
    }
    let cancelled = false;
    fetchInstrumentMeta(position.symbol, cacheNamespace)
      .then((meta) => {
        if (!cancelled) {
          setCatalogMeta(meta);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // Runs once for this ticket mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A broker session transition cancels any pending auto-close and submit.
  useEffect(() => {
    return subscribeActiveBrokerSession((event) => {
      if (event.type === 'transition') {
        if (autoCloseTimerRef.current) {
          clearTimeout(autoCloseTimerRef.current);
          autoCloseTimerRef.current = null;
        }
        setIsSubmitting(false);
      }
    });
  }, []);

  // On resume, refresh the freshness clock immediately and reload the open
  // positions after a 350ms stagger so the refresh never collides with the
  // T+0 foreground-resume burst. Cancelled on background/unmount.
  useEffect(() => {
    let resumeRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const clearResumeRefreshTimer = () => {
      if (resumeRefreshTimer !== null) {
        clearTimeout(resumeRefreshTimer);
        resumeRefreshTimer = null;
      }
    };
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setFreshnessTick((tick) => tick + 1);
        clearResumeRefreshTimer();
        resumeRefreshTimer = setTimeout(() => {
          resumeRefreshTimer = null;
          if (isSessionCurrent()) {
            const accountId = capturedSessionRef.current.accountId;
            if (accountId) {
              void usePositionsState
                .getState()
                .refreshPositions(accountId)
                .catch(() => undefined);
            }
          }
        }, 350);
      } else {
        clearResumeRefreshTimer();
      }
    });
    return () => {
      clearResumeRefreshTimer();
      subscription.remove();
    };
  }, [isSessionCurrent]);

  // Unset SL/TP on open positions continuously track the exact live market price
  // (Bid for BUY, Ask for SELL) until the user focuses/edits or steps them.
  const liveSlPrice =
    kind === 'position' &&
    position.sl === 0 &&
    slDraft === null &&
    !slFocused &&
    liveReferencePrice !== null
      ? liveReferencePrice
      : null;
  if (liveSlPrice !== null) {
    lastSlLivePriceRef.current = liveSlPrice;
  }
  const slLivePrice =
    kind === 'position' && position.sl === 0 && slDraft === null
      ? (liveSlPrice ?? lastSlLivePriceRef.current)
      : null;
  const isSlLivePreview =
    kind === 'position' && position.sl === 0 && slDraft === null && slLivePrice !== null;

  const liveTpPrice =
    kind === 'position' &&
    position.tp === 0 &&
    tpDraft === null &&
    !tpFocused &&
    liveReferencePrice !== null
      ? liveReferencePrice
      : null;
  if (liveTpPrice !== null) {
    lastTpLivePriceRef.current = liveTpPrice;
  }
  const tpLivePrice =
    kind === 'position' && position.tp === 0 && tpDraft === null
      ? (liveTpPrice ?? lastTpLivePriceRef.current)
      : null;
  const isTpLivePreview =
    kind === 'position' && position.tp === 0 && tpDraft === null && tpLivePrice !== null;

  // Display values shown in the SL/TP inputs: user draft first, then live market
  // price preview (when unset on open positions), then saved broker level, then empty.
  const slInput =
    slDraft !== null
      ? slDraft
      : slLivePrice !== null
        ? formatPriceWithDigits(slLivePrice, displayDigits)
        : position.sl > 0
          ? formatPriceWithDigits(position.sl, displayDigits)
          : '';
  const tpInput =
    tpDraft !== null
      ? tpDraft
      : tpLivePrice !== null
        ? formatPriceWithDigits(tpLivePrice, displayDigits)
        : position.tp > 0
          ? formatPriceWithDigits(position.tp, displayDigits)
          : '';

  // Submitted/effective values: untouched live-price previews stay empty so they
  // are never validated as wrong-side, never mark the sheet dirty, and are only
  // sent to the broker once the user explicitly edits SL or TP.
  const slSubmittedInput = isSlLivePreview ? '' : slInput;
  const tpSubmittedInput = isTpLivePreview ? '' : tpInput;
  const parsedSl = parseProtectionInput(slSubmittedInput).value;
  const parsedTp = parseProtectionInput(tpSubmittedInput).value;
  const trimmedVolumeInput = volumeInput.trim().replace(/,/g, '.');
  const parsedVolume = trimmedVolumeInput === '' ? Number.NaN : Number(trimmedVolumeInput);
  const parsedPendingPrice = Number(pendingPriceInput.trim());
  const parsedPendingLimit = Number(pendingLimitPriceInput.trim());
  const isStopLimitOrder = (position.orderType ?? '').toLowerCase().includes('stop_limit');

  const volumeConstraints = useMemo(
    () =>
      resolveTradeVolumeConstraints({
        positionVolume: position.volume,
        isCloseMode: mode === 'close',
        positionVolumeStep: position.volumeStep ?? null,
        catalogVolumeStep: catalogMeta?.stepVolume ?? null,
        catalogMinVolume:
          (catalogMeta?.minVolume && catalogMeta.minVolume > 0 ? catalogMeta.minVolume : position.minVolume) ?? null,
        catalogMaxVolume:
          (catalogMeta?.maxVolume && catalogMeta.maxVolume > 0 ? catalogMeta.maxVolume : position.maxVolume) ?? null,
      }),
    [mode, position.volume, position.volumeStep, position.minVolume, position.maxVolume, catalogMeta],
  );

  // Reference price for the points fields: the executable side for open
  // positions, the trigger price for pending orders.
  const protectionPointsRef =
    kind === 'pending-order'
      ? parsedPendingPrice > 0
        ? parsedPendingPrice
        : position.openPrice
      : position.side === 'BUY'
        ? effectiveQuoteSnap?.bid || position.openPrice
        : effectiveQuoteSnap?.ask || position.openPrice;

  const slPointsDisplay =
    digits !== null && parsedSl > 0 && protectionPointsRef > 0
      ? String(priceToPoints(parsedSl, protectionPointsRef, digits))
      : '';
  const tpPointsDisplay =
    digits !== null && parsedTp > 0 && protectionPointsRef > 0
      ? String(priceToPoints(parsedTp, protectionPointsRef, digits))
      : '';

  // Memoized validation: volume checks run only at input cadence; protection checks
  // short-circuit when inputs are empty / untouched live previews.
  const modifyVolumeError = useMemo(
    () =>
      kind === 'position' && mode === 'modify'
        ? validateModifyVolume(volumeInput, position.volume, volumeConstraints)
        : null,
    [kind, mode, volumeInput, position.volume, volumeConstraints],
  );
  const closeVolumeError = useMemo(
    () =>
      kind === 'position' && mode === 'close'
        ? validateCloseVolume(volumeInput, position.volume, volumeConstraints)
        : null,
    [kind, mode, volumeInput, position.volume, volumeConstraints],
  );
  const slViolation = useMemo(() => {
    if (slSubmittedInput === '' && parsedSl === 0) {
      return null;
    }
    return kind === 'pending-order'
      ? pendingProtectionViolation({
          side: position.side,
          role: 'SL',
          rawInput: slSubmittedInput,
          price: parsedSl,
          orderPrice: parsedPendingPrice,
          limitPrice: parsedPendingLimit,
          isStopLimit: isStopLimitOrder,
          digits,
          tickSize,
        })
      : protectionLevelViolation({
          side: position.side,
          role: 'SL',
          rawInput: slSubmittedInput,
          price: parsedSl,
          liveQuote: liveValidationQuote,
          digits,
          tickSize,
        });
  }, [
    kind,
    position.side,
    slSubmittedInput,
    parsedSl,
    parsedPendingPrice,
    parsedPendingLimit,
    isStopLimitOrder,
    digits,
    tickSize,
    liveValidationQuote,
  ]);
  const tpViolation = useMemo(() => {
    if (tpSubmittedInput === '' && parsedTp === 0) {
      return null;
    }
    return kind === 'pending-order'
      ? pendingProtectionViolation({
          side: position.side,
          role: 'TP',
          rawInput: tpSubmittedInput,
          price: parsedTp,
          orderPrice: parsedPendingPrice,
          limitPrice: parsedPendingLimit,
          isStopLimit: isStopLimitOrder,
          digits,
          tickSize,
        })
      : protectionLevelViolation({
          side: position.side,
          role: 'TP',
          rawInput: tpSubmittedInput,
          price: parsedTp,
          liveQuote: liveValidationQuote,
          digits,
          tickSize,
        });
  }, [
    kind,
    position.side,
    tpSubmittedInput,
    parsedTp,
    parsedPendingPrice,
    parsedPendingLimit,
    isStopLimitOrder,
    digits,
    tickSize,
    liveValidationQuote,
  ]);
  const pendingPriceViolation = useMemo(
    () =>
      kind === 'pending-order'
        ? pendingOrderPriceViolation({
            orderType: position.orderType ?? '',
            side: position.side,
            price: parsedPendingPrice,
            limitPrice: parsedPendingLimit,
            liveQuote: liveValidationQuote,
            digits,
            tickSize,
            stopsLevel,
          })
        : null,
    [
      kind,
      position.orderType,
      position.side,
      parsedPendingPrice,
      parsedPendingLimit,
      liveValidationQuote,
      digits,
      tickSize,
      stopsLevel,
    ],
  );
  const noPriceReferenceError =
    kind === 'position' && mode === 'modify' && !hasProtectionReference
      ? 'No live price is available to place Stop Loss or Take Profit levels'
      : null;

  // Keep SL/TP wrong-side feedback non-intrusive (red input border + disabled submit)
  // instead of popping an alert banner below the buttons on every live tick/keystroke.
  const errorBanner =
    submitError ??
    noPriceReferenceError ??
    (mode === 'close' ? closeVolumeError : modifyVolumeError);

  // Dirty tracking against the levels captured when the dialog opened.
  // Untouched live-price previews resolve to empty submitted values
  // (parsedSl === 0 / parsedTp === 0) and stay clean (isDirty === false)
  // until the user explicitly edits or steps SL/TP.
  const isDirty = useMemo(() => {
    if (kind === 'pending-order') {
      if (Math.abs(parsedPendingPrice - position.openPrice) > 1e-10) return true;
      if (
        isStopLimitOrder &&
        Math.abs(parsedPendingLimit - (position.limitPrice ?? 0)) > 1e-10
      ) {
        return true;
      }
      if (Math.abs(parsedSl - position.sl) > 1e-10) return true;
      if (Math.abs(parsedTp - position.tp) > 1e-10) return true;
      if (expiryMode !== initialExpiryModeRef.current) return true;
      if (expiryDateMs !== initialExpiryDateMsRef.current) return true;
      return false;
    }
    if (mode === 'close') {
      return Number.isFinite(parsedVolume) && Math.abs(parsedVolume - position.volume) > 1e-8;
    }
    if (Math.abs(parsedSl - initialLevelsRef.current.sl) > 1e-10) return true;
    if (Math.abs(parsedTp - initialLevelsRef.current.tp) > 1e-10) return true;
    if (commentInput.trim().slice(0, 31) !== initialLevelsRef.current.comment) return true;
    if (Number.isFinite(parsedVolume) && Math.abs(parsedVolume - position.volume) > 1e-8) return true;
    return false;
  }, [
    kind,
    mode,
    parsedPendingPrice,
    parsedPendingLimit,
    isStopLimitOrder,
    parsedSl,
    parsedTp,
    expiryMode,
    expiryDateMs,
    commentInput,
    parsedVolume,
    position.openPrice,
    position.limitPrice,
    position.sl,
    position.tp,
    position.volume,
  ]);

  const validationError =
    noPriceReferenceError ??
    (mode === 'close' ? closeVolumeError : modifyVolumeError) ??
    (kind === 'pending-order' ? pendingPriceViolation : null) ??
    slViolation ??
    tpViolation;

  const modifyDisabled =
    isSubmitting || !isDirty || validationError !== null;
  const closeDisabled = isSubmitting || closeVolumeError !== null;
  const liveBid = effectiveQuoteSnap?.bid ?? 0;
  const liveAsk = effectiveQuoteSnap?.ask ?? 0;
  const sellMarketDisabled = isSubmitting || !(liveBid > 0);
  const buyMarketDisabled = isSubmitting || !(liveAsk > 0);

  // Keep latest mutable render state in a ref so memoized form/dock callbacks
  // remain referentially stable across live quote ticks and keystrokes.
  const latestHandlerStateRef = useRef({
    kind,
    mode,
    position,
    volumeInput,
    parsedVolume,
    volumeConstraints,
    slInput,
    tpInput,
    slDraft,
    tpDraft,
    slSubmittedInput,
    tpSubmittedInput,
    parsedSl,
    parsedTp,
    commentInput,
    pendingPriceInput,
    pendingLimitPriceInput,
    expiryMode,
    expiryDateMs,
    digits,
    displayDigits,
    tickSize,
    stopsLevel,
    liveReferencePrice,
    protectionPointsRef,
    hasProtectionReference,
    isSubmitting,
    submissionDeps,
    onClose,
    onClosePosition,
  });
  latestHandlerStateRef.current = {
    kind,
    mode,
    position,
    volumeInput,
    parsedVolume,
    volumeConstraints,
    slInput,
    tpInput,
    slDraft,
    tpDraft,
    slSubmittedInput,
    tpSubmittedInput,
    parsedSl,
    parsedTp,
    commentInput,
    pendingPriceInput,
    pendingLimitPriceInput,
    expiryMode,
    expiryDateMs,
    digits,
    displayDigits,
    tickSize,
    stopsLevel,
    liveReferencePrice,
    protectionPointsRef,
    hasProtectionReference,
    isSubmitting,
    submissionDeps,
    onClose,
    onClosePosition,
  };

  // Mode switching clears transient banners and keeps a sane volume draft.
  const switchDialogMode = useCallback((nextMode: ModifyPositionDialogMode) => {
    const { mode: currentMode, volumeInput: currentVolumeInput, position: currentPosition, volumeConstraints: currentConstraints } = latestHandlerStateRef.current;
    if (nextMode === currentMode) {
      return;
    }
    triggerLightHaptic();
    setSubmitError(null);
    setSuccessBanner(null);
    setMode(nextMode);
    if (nextMode === 'close') {
      const trimmed = currentVolumeInput.trim().replace(/,/g, '.');
      const parsed = trimmed === '' ? Number.NaN : Number(trimmed);
      const keepVolume = parsed > 0 && parsed <= currentPosition.volume + 1e-8;
      if (!keepVolume) {
        setVolumeInput(formatTradeVolume(currentPosition.volume, currentConstraints.precision));
      }
    }
  }, []);

  const handleVolumeChange = useCallback((text: string) => {
    setSubmitError(null);
    const sanitized = sanitizeVolumeDraft(text);
    if (sanitized !== null) {
      setVolumeInput(sanitized);
    }
  }, []);

  const handleVolumeBlur = useCallback(() => {
    const { kind: currentKind, volumeInput: currentVolumeInput, position: currentPosition, volumeConstraints: currentConstraints, mode: currentMode } = latestHandlerStateRef.current;
    if (currentKind === 'pending-order') {
      return;
    }
    const normalized = normalizeTradeVolumeInput(
      currentVolumeInput,
      currentPosition.volume,
      currentConstraints,
      currentMode === 'close',
    );
    setVolumeInput(normalized.formatted);
  }, []);

  const handleVolumeStep = useCallback((direction: 1 | -1) => {
    const { parsedVolume, position, volumeConstraints, mode } = latestHandlerStateRef.current;
    triggerLightHaptic();
    setSubmitError(null);
    const current =
      Number.isFinite(parsedVolume) && parsedVolume > 0 ? parsedVolume : position.volume;
    const stepped = stepTradeVolume(current, direction, volumeConstraints, mode === 'close');
    setVolumeInput(formatTradeVolume(stepped, volumeConstraints.precision));
  }, []);

  const handleStepProtection = useCallback((role: 'SL' | 'TP', direction: 1 | -1) => {
    const { slInput, tpInput, liveReferencePrice, protectionPointsRef, displayDigits, tickSize } = latestHandlerStateRef.current;
    triggerLightHaptic();
    setSubmitError(null);
    const displayedCurrent = parseProtectionInput(role === 'SL' ? slInput : tpInput).value;
    const setter = role === 'SL' ? setSlDraft : setTpDraft;
    if (!(displayedCurrent > 0)) {
      const fallback = liveReferencePrice ?? (protectionPointsRef > 0 ? protectionPointsRef : null);
      if (fallback !== null) {
        setter(formatPriceWithDigits(fallback, displayDigits));
      }
      return;
    }
    const baseStep =
      tickSize && tickSize > 0
        ? tickSize
        : displayDigits !== null
          ? Math.pow(10, -displayDigits)
          : 0.01;
    const nudge = displayDigits !== null && displayDigits >= 2 ? baseStep * 10 : baseStep;
    const rawNext = displayedCurrent + direction * nudge;
    const nextPrice = rawNext > 0 ? rawNext : baseStep;
    setter(formatPriceWithDigits(nextPrice, displayDigits));
  }, []);

  const handleSlPointsChange = useCallback((text: string) => {
    const { kind, position, protectionPointsRef, digits } = latestHandlerStateRef.current;
    setSubmitError(null);
    const clean = text.replace(/\D/g, '');
    if (clean === '' || Number(clean) === 0) {
      setSlDraft(kind === 'position' && position.sl === 0 ? null : '');
      return;
    }
    setSlDraft(pointsToPrice(Number(clean), position.side, 'SL', protectionPointsRef, digits));
  }, []);

  const handleTpPointsChange = useCallback((text: string) => {
    const { kind, position, protectionPointsRef, digits } = latestHandlerStateRef.current;
    setSubmitError(null);
    const clean = text.replace(/\D/g, '');
    if (clean === '' || Number(clean) === 0) {
      setTpDraft(kind === 'position' && position.tp === 0 ? null : '');
      return;
    }
    setTpDraft(pointsToPrice(Number(clean), position.side, 'TP', protectionPointsRef, digits));
  }, []);

  const handleApplyProtectionPreset = useCallback((role: 'SL' | 'TP', pips: number) => {
    const { position, protectionPointsRef, displayDigits, tickSize, stopsLevel } = latestHandlerStateRef.current;
    triggerLightHaptic();
    setSubmitError(null);
    const presetPrice = computePresetProtectionPrice({
      side: position.side,
      role,
      pips,
      refPrice: protectionPointsRef,
      digits: displayDigits,
      tickSize,
      stopsLevel,
    });
    if (presetPrice === null) {
      return;
    }
    if (role === 'SL') {
      setSlDraft(presetPrice);
    } else {
      setTpDraft(presetPrice);
    }
  }, []);

  const handleApplySlPreset = useCallback(
    (pips: number) => handleApplyProtectionPreset('SL', pips),
    [handleApplyProtectionPreset],
  );
  const handleApplyTpPreset = useCallback(
    (pips: number) => handleApplyProtectionPreset('TP', pips),
    [handleApplyProtectionPreset],
  );
  const handleSlChange = useCallback((text: string) => {
    setSubmitError(null);
    setSlDraft(text.replace(/,/g, '.'));
  }, []);
  const handleTpChange = useCallback((text: string) => {
    setSubmitError(null);
    setTpDraft(text.replace(/,/g, '.'));
  }, []);
  const handleClearSl = useCallback(() => {
    const { kind, position } = latestHandlerStateRef.current;
    setSubmitError(null);
    setSlDraft(kind === 'position' && position.sl === 0 ? null : '');
  }, []);
  const handleClearTp = useCallback(() => {
    const { kind, position } = latestHandlerStateRef.current;
    setSubmitError(null);
    setTpDraft(kind === 'position' && position.tp === 0 ? null : '');
  }, []);
  const handleStepSl = useCallback(
    (dir: 1 | -1) => handleStepProtection('SL', dir),
    [handleStepProtection],
  );
  const handleStepTp = useCallback(
    (dir: 1 | -1) => handleStepProtection('TP', dir),
    [handleStepProtection],
  );
  const handleSlFocusChange = useCallback((focused: boolean) => {
    const { kind, position, slDraft } = latestHandlerStateRef.current;
    setSlFocused(focused);
    if (!focused && kind === 'position' && position.sl === 0 && slDraft !== null && slDraft.trim() === '') {
      setSlDraft(null);
    }
  }, []);
  const handleTpFocusChange = useCallback((focused: boolean) => {
    const { kind, position, tpDraft } = latestHandlerStateRef.current;
    setTpFocused(focused);
    if (!focused && kind === 'position' && position.tp === 0 && tpDraft !== null && tpDraft.trim() === '') {
      setTpDraft(null);
    }
  }, []);
  const handlePendingPriceChange = useCallback((text: string) => {
    setSubmitError(null);
    setPendingPriceInput(text);
  }, []);
  const handlePendingLimitPriceChange = useCallback((text: string) => {
    setSubmitError(null);
    setPendingLimitPriceInput(text);
  }, []);
  const handleExpiryModeChange = useCallback((nextMode: PendingExpiryMode) => {
    setSubmitError(null);
    setExpiryMode(nextMode);
  }, []);
  const handleExpiryDateMsChange = useCallback((ms: number) => {
    setSubmitError(null);
    setExpiryDateMs(ms);
  }, []);
  const handleCommentChange = useCallback((text: string) => {
    setSubmitError(null);
    setCommentInput(text.slice(0, 31));
  }, []);

  const handleRequestClose = useCallback(() => {
    if (isSubmitting) {
      return;
    }
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSubmitting, onClose]);

  // Applies one submit outcome: saves partial progress at once, shows the
  // result, and auto-closes shortly after a full success.
  const applyOutcome = useCallback((outcome: SubmissionOutcome, fallbackMessage: string): boolean => {
    const { parsedSl, parsedTp, commentInput, onClose: currentOnClose } = latestHandlerStateRef.current;
    // Step 1 may have saved new levels even when step 2 failed; remember
    // them immediately so a retry does not resend unchanged SL/TP.
    if (outcome.savedLevels) {
      initialLevelsRef.current = outcome.savedLevels;
      setSavedLevelsVersion((version) => version + 1);
    }
    if (outcome.ignoredStaleSession) {
      setIsSubmitting(false);
      return false;
    }
    if (outcome.ok) {
      setSubmitError(null);
      setSuccessBanner(outcome.message ?? fallbackMessage);
      const savedSl = outcome.savedLevels?.sl ?? parsedSl;
      const savedTp = outcome.savedLevels?.tp ?? parsedTp;
      const savedComment =
        outcome.savedLevels?.comment ?? commentInput.trim().slice(0, 31);
      if (autoCloseTimerRef.current) {
        clearTimeout(autoCloseTimerRef.current);
      }
      autoCloseTimerRef.current = setTimeout(() => {
        if (isSessionCurrent()) {
          currentOnClose(savedSl, savedTp, savedComment);
        }
      }, 600);
      return true;
    }
    setSuccessBanner(null);
    setSubmitError(outcome.error ?? fallbackMessage);
    setIsSubmitting(false);
    return false;
  }, [isSessionCurrent]);

  const handleSubmitModify = useCallback(async () => {
    const {
      kind,
      position,
      pendingPriceInput,
      pendingLimitPriceInput,
      slSubmittedInput,
      tpSubmittedInput,
      expiryMode,
      expiryDateMs,
      digits,
      tickSize,
      stopsLevel,
      volumeInput,
      commentInput,
      volumeConstraints,
      hasProtectionReference,
      isSubmitting,
      submissionDeps,
    } = latestHandlerStateRef.current;
    if (isSubmitting || autoCloseTimerRef.current) {
      return;
    }
    setSubmitError(null);
    setSuccessBanner(null);
    setIsSubmitting(true);
    try {
      const outcome =
        kind === 'pending-order'
          ? await executeModifyPendingOrderSubmit(
              {
                position,
                priceInput: pendingPriceInput,
                limitPriceInput: pendingLimitPriceInput,
                slInput: slSubmittedInput,
                tpInput: tpSubmittedInput,
                expiryMode,
                expiryDateMs,
                initialExpiryMode: initialExpiryModeRef.current,
                initialExpirySeconds: initialExpirySecondsRef.current,
                digits,
                tickSize,
                stopsLevel,
              },
              submissionDeps,
            )
          : await executeModifyPositionSubmit(
              {
                position,
                initialLevels: initialLevelsRef.current,
                volumeInput,
                slInput: slSubmittedInput,
                tpInput: tpSubmittedInput,
                commentInput,
                digits,
                tickSize,
                volumeConstraints,
                hasProtectionReference,
              },
              submissionDeps,
            );
      applyOutcome(
        outcome,
        kind === 'pending-order'
          ? 'Pending order modified successfully'
          : 'Position modified successfully',
      );
    } catch (err) {
      if (!isSessionCurrent()) {
        setIsSubmitting(false);
        return;
      }
      setSuccessBanner(null);
      setSubmitError(err instanceof Error ? err.message : 'Failed to modify. Please try again.');
      setIsSubmitting(false);
    }
  }, [applyOutcome, isSessionCurrent]);

  const handleSubmitClose = useCallback(async () => {
    const {
      position,
      volumeInput,
      volumeConstraints,
      isSubmitting,
      submissionDeps,
      onClosePosition,
    } = latestHandlerStateRef.current;
    if (isSubmitting || autoCloseTimerRef.current) {
      return;
    }
    setSubmitError(null);
    setSuccessBanner(null);
    setIsSubmitting(true);
    try {
      const outcome = await executeClosePositionSubmit(
        {
          position,
          volumeInput,
          volumeConstraints,
          onClosePositionOverride: onClosePosition,
        },
        submissionDeps,
      );
      applyOutcome(outcome, 'Position closed successfully');
    } catch (err) {
      if (!isSessionCurrent()) {
        setIsSubmitting(false);
        return;
      }
      setSuccessBanner(null);
      setSubmitError(err instanceof Error ? err.message : 'Failed to close position.');
      setIsSubmitting(false);
    }
  }, [applyOutcome, isSessionCurrent]);

  const handleMarketOrder = useCallback(async (clickedSide: 'BUY' | 'SELL') => {
    const {
      position,
      volumeInput,
      slSubmittedInput,
      tpSubmittedInput,
      commentInput,
      digits,
      tickSize,
      volumeConstraints,
      isSubmitting,
      submissionDeps,
    } = latestHandlerStateRef.current;
    if (isSubmitting || autoCloseTimerRef.current) {
      return;
    }
    setSubmitError(null);
    setSuccessBanner(null);
    setIsSubmitting(true);
    try {
      const outcome = await executeMarketOrderFromDialog(
        {
          symbol: position.symbol,
          clickedSide,
          volumeInput,
          slInput: slSubmittedInput,
          tpInput: tpSubmittedInput,
          commentInput,
          digits,
          tickSize,
          volumeConstraints,
        },
        submissionDeps,
      );
      applyOutcome(
        outcome,
        clickedSide === 'BUY'
          ? 'Buy market order placed successfully'
          : 'Sell market order placed successfully',
      );
    } catch (err) {
      if (!isSessionCurrent()) {
        setIsSubmitting(false);
        return;
      }
      setSuccessBanner(null);
      setSubmitError(err instanceof Error ? err.message : 'Failed to place market order.');
      setIsSubmitting(false);
    }
  }, [applyOutcome, isSessionCurrent]);

  const handleSellByMarket = useCallback(() => {
    void handleMarketOrder('SELL');
  }, [handleMarketOrder]);
  const handleBuyByMarket = useCallback(() => {
    void handleMarketOrder('BUY');
  }, [handleMarketOrder]);

  // Cancels an active pending order (Buy Limit, Sell Limit, Buy Stop, Sell Stop,
  // Buy Stop Limit, or Sell Stop Limit) after explicit confirmation.
  const runCancelPendingOrder = useCallback(async () => {
    const {
      kind: currentKind,
      position: currentPosition,
      isSubmitting: submittingNow,
      submissionDeps: depsNow,
    } = latestHandlerStateRef.current;
    if (currentKind !== 'pending-order' || submittingNow || autoCloseTimerRef.current) {
      return;
    }
    setSubmitError(null);
    setSuccessBanner(null);
    setIsSubmitting(true);
    try {
      const outcome = await executeCancelPendingOrderSubmit(
        { position: currentPosition },
        depsNow,
      );
      applyOutcome(
        outcome,
        `${formatPendingOrderTypeLabel(currentPosition.orderType)} #${currentPosition.id} cancelled`,
      );
    } catch (err) {
      if (!isSessionCurrent()) {
        setIsSubmitting(false);
        return;
      }
      setSuccessBanner(null);
      setSubmitError(err instanceof Error ? err.message : 'Failed to cancel pending order.');
      setIsSubmitting(false);
    }
  }, [applyOutcome, isSessionCurrent]);

  const handleCancelPendingOrder = useCallback(() => {
    const {
      kind: currentKind,
      position: currentPosition,
      isSubmitting: submittingNow,
    } = latestHandlerStateRef.current;
    if (currentKind !== 'pending-order' || submittingNow || autoCloseTimerRef.current) {
      return;
    }
    triggerLightHaptic();
    const orderLabel = formatPendingOrderTypeLabel(currentPosition.orderType);
    Alert.alert(
      'Cancel Pending Order',
      `Cancel ${orderLabel} #${currentPosition.id} (${currentPosition.symbol.trim().toUpperCase()})?`,
      [
        { text: 'Keep Order', style: 'cancel' },
        {
          text: 'Cancel Order',
          style: 'destructive',
          onPress: () => {
            if (isSessionCurrent()) {
              void runCancelPendingOrder();
            }
          },
        },
      ],
      { cancelable: true },
    );
  }, [isSessionCurrent, runCancelPendingOrder]);

  // Immediately cancels (clears to 0/null on the broker) a saved Stop Loss or
  // Take Profit on either an open position or a pending order.
  const handleCancelProtectionLevel = useCallback(async (role: 'SL' | 'TP') => {
    const {
      kind: currentKind,
      position: currentPosition,
      isSubmitting: submittingNow,
      submissionDeps: depsNow,
    } = latestHandlerStateRef.current;
    if (submittingNow || autoCloseTimerRef.current) {
      return;
    }
    if (role === 'SL' && !(initialLevelsRef.current.sl > 0)) {
      return;
    }
    if (role === 'TP' && !(initialLevelsRef.current.tp > 0)) {
      return;
    }
    triggerLightHaptic();
    setSubmitError(null);
    setSuccessBanner(null);
    setIsSubmitting(true);
    try {
      const outcome = await executeCancelProtectionLevelSubmit(
        {
          kind: currentKind,
          position: currentPosition,
          initialLevels: initialLevelsRef.current,
          role,
        },
        depsNow,
      );
      if (outcome.ignoredStaleSession) {
        setIsSubmitting(false);
        return;
      }
      if (outcome.ok) {
        if (outcome.savedLevels) {
          initialLevelsRef.current = outcome.savedLevels;
          setSavedLevelsVersion((version) => version + 1);
        }
        if (role === 'SL') {
          setSlDraft(currentKind === 'position' ? null : '');
        } else {
          setTpDraft(currentKind === 'position' ? null : '');
        }
        setSubmitError(null);
        setSuccessBanner(outcome.message ?? (role === 'SL' ? 'Stop Loss cancelled' : 'Take Profit cancelled'));
        setIsSubmitting(false);
        return;
      }
      setSuccessBanner(null);
      setSubmitError(outcome.error ?? (role === 'SL' ? 'Failed to cancel Stop Loss.' : 'Failed to cancel Take Profit.'));
      setIsSubmitting(false);
    } catch (err) {
      if (!isSessionCurrent()) {
        setIsSubmitting(false);
        return;
      }
      setSuccessBanner(null);
      setSubmitError(err instanceof Error ? err.message : 'Failed to cancel protection level.');
      setIsSubmitting(false);
    }
  }, [isSessionCurrent]);

  const handleCancelSl = useCallback(() => {
    void handleCancelProtectionLevel('SL');
  }, [handleCancelProtectionLevel]);
  const handleCancelTp = useCallback(() => {
    void handleCancelProtectionLevel('TP');
  }, [handleCancelProtectionLevel]);

  const symbolDisplayText = useMemo(
    () => formatSymbolWithDescription(position.symbol, description),
    [position.symbol, description],
  );
  const symbolPrefix = `${position.symbol.trim()}, `;
  const headerSubtitle = symbolDisplayText.startsWith(symbolPrefix)
    ? symbolDisplayText.slice(symbolPrefix.length).trim()
    : null;
  const volumeDelta = useMemo(
    () =>
      kind === 'position' && Number.isFinite(parsedVolume)
        ? computeVolumeDelta(parsedVolume, position.volume, volumeConstraints.precision)
        : { direction: 'none' as const, absDelta: 0, badgeText: null },
    [kind, parsedVolume, position.volume, volumeConstraints.precision],
  );
  const actionVolume = Number.isFinite(parsedVolume) ? parsedVolume : position.volume;
  const displayActionVolume = useMemo(
    () => formatTradeVolume(actionVolume > 0 ? actionVolume : position.volume, volumeConstraints.precision),
    [actionVolume, position.volume, volumeConstraints.precision],
  );
  const displayCloseDeltaVolume = useMemo(
    () =>
      formatTradeVolume(
        volumeDelta.absDelta > 0 ? volumeDelta.absDelta : position.volume,
        volumeConstraints.precision,
      ),
    [volumeDelta.absDelta, position.volume, volumeConstraints.precision],
  );
  const contractVolumeChip = useMemo(
    () => formatContractVolumeChip(actionVolume, contractSize, contractUnit),
    [actionVolume, contractSize, contractUnit],
  );
  const liveAccountCurrency = useLiveAccountState((state) => state.currency);
  const tradingAccountCurrency = useTradingState((state) => state.account?.currency);
  const accountCurrency = liveAccountCurrency || tradingAccountCurrency || 'USD';
  const impactAnchorPrice =
    kind === 'pending-order'
      ? isStopLimitOrder && parsedPendingLimit > 0
        ? parsedPendingLimit
        : parsedPendingPrice > 0
          ? parsedPendingPrice
          : position.openPrice
      : position.openPrice;
  const tickValue = normalizePositiveFinite(position.tickValue ?? catalogMeta?.tickValue);
  const slImpact = useMemo(
    () =>
      parsedSl > 0
        ? computeProtectionImpact({
            side: position.side,
            role: 'SL',
            targetPrice: parsedSl,
            openPrice: impactAnchorPrice,
            refPrice: protectionPointsRef,
            volume: actionVolume,
            digits: displayDigits,
            tickSize,
            tickValue,
            contractSize,
            symbol: position.symbol,
            accountCurrency,
          })
        : null,
    [
      parsedSl,
      position.side,
      impactAnchorPrice,
      protectionPointsRef,
      actionVolume,
      displayDigits,
      tickSize,
      tickValue,
      contractSize,
      position.symbol,
      accountCurrency,
    ],
  );
  const tpImpact = useMemo(
    () =>
      parsedTp > 0
        ? computeProtectionImpact({
            side: position.side,
            role: 'TP',
            targetPrice: parsedTp,
            openPrice: impactAnchorPrice,
            refPrice: protectionPointsRef,
            volume: actionVolume,
            digits: displayDigits,
            tickSize,
            tickValue,
            contractSize,
            symbol: position.symbol,
            accountCurrency,
          })
        : null,
    [
      parsedTp,
      position.side,
      impactAnchorPrice,
      protectionPointsRef,
      actionVolume,
      displayDigits,
      tickSize,
      tickValue,
      contractSize,
      position.symbol,
      accountCurrency,
    ],
  );
  const rrAnchorPrice =
    kind === 'pending-order'
      ? protectionPointsRef
      : position.openPrice > 0
        ? position.openPrice
        : protectionPointsRef;
  const riskReward = useMemo(
    () =>
      parsedSl > 0 && parsedTp > 0 && !slViolation && !tpViolation
        ? computeRiskRewardRatio({
            side: position.side,
            anchorPrice: rrAnchorPrice,
            slPrice: parsedSl,
            tpPrice: parsedTp,
          })
        : null,
    [parsedSl, parsedTp, slViolation, tpViolation, position.side, rrAnchorPrice],
  );
  const slViolationHint = useMemo(() => formatConciseViolationHint(slViolation), [slViolation]);
  const tpViolationHint = useMemo(() => formatConciseViolationHint(tpViolation), [tpViolation]);
  const canUseProtectionPresets = hasProtectionReference && displayDigits !== null && protectionPointsRef > 0;

  const quoteStripNode = useMemo(
    () => (
      <LiveQuoteStrip
        symbol={position.symbol}
        openPrice={position.openPrice}
        digits={digits}
        active={active}
        palette={palette}
      />
    ),
    [position.symbol, position.openPrice, digits, active, palette],
  );

  const isPartialClose =
    kind === 'position' &&
    Number.isFinite(parsedVolume) &&
    parsedVolume > 0 &&
    parsedVolume < position.volume - 1e-8;
  const modifyButtonLabel = !isDirty
    ? 'Modify'
    : kind === 'pending-order'
      ? `Modify #${position.id} · ${position.symbol}`
      : volumeDelta.direction === 'decrease'
        ? `Partial Close #${position.id} · ${displayCloseDeltaVolume} ${position.symbol}`
        : `Modify #${position.id} · ${position.side} ${displayActionVolume} ${position.symbol}`;
  const closeButtonLabel = isPartialClose
    ? `Partial Close #${position.id} · ${displayActionVolume} ${position.symbol}`
    : 'Close';
  const cancelPendingButtonLabel =
    kind === 'pending-order'
      ? `Cancel ${formatPendingOrderTypeLabel(position.orderType)}`
      : undefined;
  const hasSavedSl = initialLevelsRef.current.sl > 0;
  const hasSavedTp = initialLevelsRef.current.tp > 0;

  const formNode = (
    <ModifyPositionForm
      kind={kind}
      mode={mode}
      position={position}
      symbolDisplayText={symbolDisplayText}
      digits={digits}
      active={active}
      palette={palette}
      isDark={isDark}
      volumeInput={volumeInput}
      volumePrecision={volumeConstraints.precision}
      volumeReadOnly={kind === 'pending-order'}
      volumeInvalid={validationError !== null && (mode === 'close' ? closeVolumeError !== null : modifyVolumeError !== null)}
      contractVolumeChip={contractVolumeChip}
      volumeDelta={volumeDelta}
      onVolumeChange={handleVolumeChange}
      onVolumeBlur={handleVolumeBlur}
      onVolumeStep={handleVolumeStep}
      onSwitchMode={switchDialogMode}
      slInput={slInput}
      tpInput={tpInput}
      slIsLivePreview={isSlLivePreview}
      tpIsLivePreview={isTpLivePreview}
      slImpact={slImpact}
      tpImpact={tpImpact}
      riskReward={riskReward}
      slViolationHint={slViolationHint}
      tpViolationHint={tpViolationHint}
      canUseProtectionPresets={canUseProtectionPresets}
      onApplySlPreset={handleApplySlPreset}
      onApplyTpPreset={handleApplyTpPreset}
      isDirty={isDirty}
      slPointsDisplay={slPointsDisplay}
      tpPointsDisplay={tpPointsDisplay}
      slInvalid={slViolation !== null}
      tpInvalid={tpViolation !== null}
      protectionDisabled={kind === 'position' && !hasProtectionReference}
      pointsDisabled={!hasProtectionReference || digits === null}
      onSlChange={handleSlChange}
      onTpChange={handleTpChange}
      onClearSl={handleClearSl}
      onClearTp={handleClearTp}
      hasSavedSl={hasSavedSl}
      hasSavedTp={hasSavedTp}
      onCancelSl={handleCancelSl}
      onCancelTp={handleCancelTp}
      onStepSl={handleStepSl}
      onStepTp={handleStepTp}
      onSlPointsChange={handleSlPointsChange}
      onTpPointsChange={handleTpPointsChange}
      onSlFocusChange={handleSlFocusChange}
      onTpFocusChange={handleTpFocusChange}
      initialFocusProtection={initialFocusProtection}
      pendingPriceInput={pendingPriceInput}
      pendingPriceInvalid={pendingPriceViolation !== null}
      onPendingPriceChange={handlePendingPriceChange}
      isStopLimitOrder={isStopLimitOrder}
      pendingLimitPriceInput={pendingLimitPriceInput}
      pendingLimitPriceInvalid={pendingPriceViolation !== null}
      onPendingLimitPriceChange={handlePendingLimitPriceChange}
      expiryMode={expiryMode}
      expiryDateMs={expiryDateMs}
      onExpiryModeChange={handleExpiryModeChange}
      onExpiryDateMsChange={handleExpiryDateMsChange}
      commentInput={commentInput}
      onCommentChange={handleCommentChange}
      modifyButtonLabel={modifyButtonLabel}
      closeButtonLabel={closeButtonLabel}
      cancelPendingButtonLabel={cancelPendingButtonLabel}
      cancelPendingDisabled={isSubmitting}
      onCancelPendingOrder={kind === 'pending-order' ? handleCancelPendingOrder : undefined}
      modifyDisabled={modifyDisabled}
      closeDisabled={closeDisabled}
      sellMarketDisabled={sellMarketDisabled}
      buyMarketDisabled={buyMarketDisabled}
      isSubmitting={isSubmitting}
      onSubmitModify={handleSubmitModify}
      onSubmitClose={handleSubmitClose}
      onSellByMarket={handleSellByMarket}
      onBuyByMarket={handleBuyByMarket}
      errorBanner={errorBanner}
      successBanner={successBanner}
      quoteStripNode={quoteStripNode}
      hideActionDock={false}
      compact={phoneLayout.isCompactPhone}
    />
  );

  // Responsive optional side-column width helper retained for layout-contract compatibility.
  const domColumnWidth = useMemo(() => {
    const availablePanelWidth = isTabletLayout
      ? Math.min(460, Math.max(280, (Math.min(860, width * 0.96) - 36) / 2))
      : width;
    return Math.round(Math.min(196, Math.max(148, availablePanelWidth * 0.38)));
  }, [isTabletLayout, width]);
  void domColumnWidth;

  const heroNode = (
    <View style={[styles.heroWrapper, !isTabletLayout && phoneLayout.isCompactPhone && styles.heroWrapperCompact]}>
      <PositionContextStrip
        kind={kind}
        position={position}
        digits={displayDigits}
        liveMarketPrice={liveReferencePrice}
        hasSl={parsedSl > 0}
        hasTp={parsedTp > 0}
        slPrice={parsedSl > 0 ? parsedSl : null}
        tpPrice={parsedTp > 0 ? parsedTp : null}
        palette={palette}
        isDark={isDark}
        compact={!isTabletLayout && phoneLayout.isCompactPhone}
      />
    </View>
  );

  const headerNode = (
    <View
      style={[
        styles.header,
        {
          backgroundColor: plainBg,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: palette.headerBorder,
        },
      ]}
    >
      <View style={styles.headerLeft}>
        <FastPressable
          activateOnPressIn
          activateOnTouchStart
          unstable_pressDelay={0}
          disabled={isSubmitting}
          onPress={handleRequestClose}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Back"
          accessibilityState={{ disabled: isSubmitting }}
          style={[
            styles.backButton,
            {
              opacity: isSubmitting ? 0.45 : 1,
            },
          ]}
        >
          <Ionicons name="arrow-back" size={22} color={palette.titleText} />
        </FastPressable>
      </View>
      <View style={styles.headerTitleBlock}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.35}
          style={[styles.headerSymbol, { color: palette.titleText }]}
        >
          {position.symbol.trim().toUpperCase()}
        </Text>
        {headerSubtitle ? (
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.35}
            style={[styles.headerSubtitle, { color: palette.metaText }]}
          >
            {headerSubtitle}
          </Text>
        ) : null}
      </View>
      <View style={styles.headerActions}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={[styles.headerTicketText, { color: palette.metaText }]}
        >
          {`#${position.id}`}
        </Text>
      </View>
    </View>
  );

  return (
    <View
      style={[
        styles.sheet,
        { backgroundColor: plainBg },
        isTabletLayout
          ? {
              maxWidth: 640,
              width: '92%',
              alignSelf: 'center' as const,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: palette.sheetBorder,
              marginVertical: 20,
            }
          : {
              borderRadius: 0,
              borderWidth: 0,
            },
      ]}
    >
      {headerNode}
      {isTabletLayout ? (
        <ScrollView
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          showsVerticalScrollIndicator={false}
          style={styles.flexOne}
          contentContainerStyle={[
            styles.tabletScrollContent,
            { paddingBottom: Math.max(effectiveBottomInset, 22) },
          ]}
        >
          {heroNode}
          {formNode}
        </ScrollView>
      ) : (
        <View style={[styles.phoneBody, { backgroundColor: plainBg }]}>
          <ScrollView
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            showsVerticalScrollIndicator={false}
            style={styles.flexOne}
            contentContainerStyle={[
              styles.scrollContent,
              phoneLayout.isCompactPhone && styles.scrollContentCompact,
              { paddingBottom: Math.max(phoneLayout.footerBottomPadding, 20) },
            ]}
          >
            {heroNode}
            {formNode}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

// Public sheet component. Renders the overlay modal and mounts the keyed
// dialog content only while a target position or pending order is present.
export function ModifyPositionModal({
  isOpen,
  kind = 'position',
  initialMode = 'modify',
  position,
  onClose,
  onClosePosition,
  sessionScope,
  initialFocusProtection,
}: ModifyPositionModalProps) {
  const isDark = useIsDarkTheme();
  const palette = useMemo(() => getModifyPositionPalette(isDark), [isDark]);
  const { width } = useWindowDimensions();
  const rootInsets = useSafeAreaInsets();
  const isTabletModal = width >= 768;
  const dialogKey = position ? buildModifyDialogKey(kind, position, initialMode) : '';

  const handleRequestClose = useCallback(() => {
    onClose();
  }, [onClose]);

  const modalVisible = isOpen && Boolean(position);
  const syncModalStatusBar = useCallback(() => {
    StatusBar?.setBarStyle?.(isDark ? 'light-content' : 'dark-content');
  }, [isDark]);

  const handleModalShow = useCallback(() => {
    syncModalStatusBar();
    if (typeof globalThis.requestAnimationFrame === 'function') {
      globalThis.requestAnimationFrame(() => {
        syncModalStatusBar();
      });
    }
    setTimeout(syncModalStatusBar, 80);
  }, [syncModalStatusBar]);

  useEffect(() => {
    if (!modalVisible) return;
    syncModalStatusBar();
    const timer = setTimeout(syncModalStatusBar, 80);
    return () => clearTimeout(timer);
  }, [modalVisible, syncModalStatusBar]);

  return (
    <Modal
      visible={modalVisible}
      transparent
      animationType="slide"
      {...OVERLAY_MODAL_PROPS}
      onShow={handleModalShow}
      onRequestClose={handleRequestClose}
    >
      {modalVisible ? (
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      ) : null}
      <View
        style={[
          styles.backdrop,
          { backgroundColor: isTabletModal ? palette.backdrop : isDark ? palette.sheetBg : '#FFFFFF' },
        ]}
      >
        <SafeAreaView
          edges={['top', 'left', 'right']}
          style={[styles.flexOne, { backgroundColor: isTabletModal ? 'transparent' : isDark ? palette.sheetBg : '#FFFFFF' }]}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.flexOne}
          >
            {position ? (
              <ModifyPositionDialogContent
                key={dialogKey}
                dialogKey={dialogKey}
                kind={kind}
                initialMode={initialMode}
                position={position}
                active={isOpen}
                sessionScope={sessionScope}
                initialFocusProtection={initialFocusProtection}
                rootTopInset={rootInsets.top}
                rootBottomInset={rootInsets.bottom}
                onClose={onClose}
                onClosePosition={onClosePosition}
              />
            ) : null}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  backdrop: { flex: 1 },
  sheet: {
    flex: 1,
    overflow: 'hidden',
  },
  header: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 5,
    gap: 8,
  },
  headerTitleBlock: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  headerSymbol: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.bold,
    letterSpacing: -0.3,
    includeFontPadding: false,
  },
  headerSubtitle: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    includeFontPadding: false,
  },
  headerLeft: {
    minWidth: 64,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  headerActions: {
    minWidth: 64,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  backButton: {
    width: 36,
    height: 36,
    marginLeft: -6,
    borderRadius: 18,
    borderWidth: 0,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTicketText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  heroWrapper: {
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  heroWrapperCompact: {
    paddingTop: 0,
  },
  scrollContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 24,
    gap: 0,
  },
  scrollContentCompact: {
    paddingTop: 0,
    paddingBottom: 16,
    gap: 0,
  },
  tabletScrollContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
    gap: 0,
  },
  phoneBody: {
    flex: 1,
  },
  domColumn: {
    flexShrink: 0,
  },
});
