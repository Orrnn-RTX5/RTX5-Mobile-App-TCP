// Modify Position / Modify Pending Order bottom sheet.
// This file owns the dialog draft state: it is keyed per ticket so live ticks
// and profit updates never reset what the user typed, and it renders the
// toolbar, mini chart, market depth, and the controlled form body.

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import {
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

import { getCachedInstrumentMeta, type InstrumentMetaDTO } from '../../api/instrumentMeta';
import { fetchInstrumentMeta } from '../../api/instruments';
import { normalizeSymbol } from '../../domain/symbols';
import { useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import { FastPressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { captureActiveBrokerSession, subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { usePositionsState } from '../../state/positionsState';
import { useTradingState } from '../../state/tradingState';
import { useIsDarkTheme } from '../../state/themeMode';
import { getModifyPositionPalette } from './theme';
import { ModifyPositionActionDock, ModifyPositionForm } from './ModifyPositionForm';
import { PositionContextStrip } from './PositionContextStrip';
import {
  computePresetProtectionPrice,
  computeProtectionImpact,
  computeRiskRewardRatio,
  formatConciseViolationHint,
} from './utils/protectionMetrics';
import { MiniTickChart } from './MiniTickChart';
import { MiniMarketDepth } from './MiniMarketDepth';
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
  executeClosePositionSubmit,
  executeMarketOrderFromDialog,
  executeModifyPendingOrderSubmit,
  executeModifyPositionSubmit,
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
  const { width, height: windowHeight } = useWindowDimensions();
  const modalInsets = useSafeAreaInsets();
  const effectiveTopInset = Math.max(modalInsets.top, rootTopInset);
  const effectiveBottomInset = Math.max(modalInsets.bottom, rootBottomInset);
  const isTabletLayout = width >= 768;
  const phoneLayout = computeModifyPositionPhoneLayout(windowHeight, effectiveTopInset, effectiveBottomInset);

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

  // Live quote at an 80ms cadence for live SL/TP tracking and validation. The chart,
  // depth ladder, and quote strip subscribe on their own at full speed.
  const quoteSnap = useLiveQuoteSnapshot(position.symbol, active, 80);
  const effectiveQuoteSnap =
    quoteSnap ?? useTradingState.getState().quotes[normalizeSymbol(position.symbol)];

  const [freshnessTick, setFreshnessTick] = useState(0);
  const nowMs = Date.now();
  void freshnessTick;

  const liveValidationQuote = readTradeValidationQuote(effectiveQuoteSnap, nowMs);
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
  const [mode, setMode] = useState<ModifyPositionDialogMode>(initialMode);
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
  const [domNotice, setDomNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showDom] = useState(false);
  const [showMiniChart, setShowMiniChart] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showPriceLines, setShowPriceLines] = useState(true);
  const [chartResetNonce, setChartResetNonce] = useState(0);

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

  // On resume, refresh the freshness clock and reload the open positions.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setFreshnessTick((tick) => tick + 1);
        if (isSessionCurrent()) {
          const accountId = capturedSessionRef.current.accountId;
          if (accountId) {
            void usePositionsState
              .getState()
              .refreshPositions(accountId)
              .catch(() => undefined);
          }
        }
      }
    });
    return () => subscription.remove();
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

  // Live validation errors, recomputed on every quote-driven render.
  const modifyVolumeError =
    kind === 'position' && mode === 'modify'
      ? validateModifyVolume(volumeInput, position.volume, volumeConstraints)
      : null;
  const closeVolumeError =
    kind === 'position' && mode === 'close'
      ? validateCloseVolume(volumeInput, position.volume, volumeConstraints)
      : null;
  const slViolation =
    kind === 'pending-order'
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
  const tpViolation =
    kind === 'pending-order'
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
  const pendingPriceViolation =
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
      : null;
  const noPriceReferenceError =
    kind === 'position' && mode === 'modify' && !hasProtectionReference
      ? 'No live price is available to place Stop Loss or Take Profit levels'
      : null;

  // Keep SL/TP wrong-side feedback non-intrusive (red input border + disabled submit)
  // instead of popping an alert banner below the buttons on every live tick/keystroke.
  const errorBanner =
    submitError ??
    domNotice ??
    noPriceReferenceError ??
    (mode === 'close' ? closeVolumeError : modifyVolumeError);

  // Dirty tracking against the levels captured when the dialog opened.
  // Untouched live-price previews resolve to empty submitted values
  // (parsedSl === 0 / parsedTp === 0) and stay clean (isDirty === false)
  // until the user explicitly edits or steps SL/TP.
  const isDirty = (() => {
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
  })();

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

  // Mode switching clears transient banners and keeps a sane volume draft.
  const switchDialogMode = (nextMode: ModifyPositionDialogMode) => {
    if (nextMode === mode) {
      return;
    }
    triggerLightHaptic();
    setSubmitError(null);
    setSuccessBanner(null);
    setDomNotice(null);
    setMode(nextMode);
    if (nextMode === 'close') {
      const trimmed = volumeInput.trim().replace(/,/g, '.');
      const parsed = trimmed === '' ? Number.NaN : Number(trimmed);
      const keepVolume = parsed > 0 && parsed <= position.volume + 1e-8;
      if (!keepVolume) {
        setVolumeInput(formatTradeVolume(position.volume, volumeConstraints.precision));
      }
    }
  };

  const handleVolumeChange = (text: string) => {
    setSubmitError(null);
    setDomNotice(null);
    const sanitized = sanitizeVolumeDraft(text);
    if (sanitized !== null) {
      setVolumeInput(sanitized);
    }
  };

  const handleVolumeBlur = () => {
    if (kind === 'pending-order') {
      return;
    }
    const normalized = normalizeTradeVolumeInput(
      volumeInput,
      position.volume,
      volumeConstraints,
      mode === 'close',
    );
    setVolumeInput(normalized.formatted);
  };

  const handleVolumeStep = (direction: 1 | -1) => {
    triggerLightHaptic();
    setSubmitError(null);
    setDomNotice(null);
    const current =
      Number.isFinite(parsedVolume) && parsedVolume > 0 ? parsedVolume : position.volume;
    const stepped = stepTradeVolume(current, direction, volumeConstraints, mode === 'close');
    setVolumeInput(formatTradeVolume(stepped, volumeConstraints.precision));
  };

  const handleStepProtection = (role: 'SL' | 'TP', direction: 1 | -1) => {
    triggerLightHaptic();
    setSubmitError(null);
    setDomNotice(null);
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
  };

  const handleSlPointsChange = (text: string) => {
    setSubmitError(null);
    setDomNotice(null);
    const clean = text.replace(/\D/g, '');
    if (clean === '' || Number(clean) === 0) {
      setSlDraft(kind === 'position' && position.sl === 0 ? null : '');
      return;
    }
    setSlDraft(pointsToPrice(Number(clean), position.side, 'SL', protectionPointsRef, digits));
  };

  const handleTpPointsChange = (text: string) => {
    setSubmitError(null);
    setDomNotice(null);
    const clean = text.replace(/\D/g, '');
    if (clean === '' || Number(clean) === 0) {
      setTpDraft(kind === 'position' && position.tp === 0 ? null : '');
      return;
    }
    setTpDraft(pointsToPrice(Number(clean), position.side, 'TP', protectionPointsRef, digits));
  };

  const handleApplyProtectionPreset = (role: 'SL' | 'TP', pips: number) => {
    triggerLightHaptic();
    setSubmitError(null);
    setDomNotice(null);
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
  };

  const handleDomTradePress = () => {
    setDomNotice('Use the Sell or Buy buttons to execute a market order.');
  };

  const handleRequestClose = useCallback(() => {
    if (isSubmitting) {
      return;
    }
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSubmitting, onClose]);

  // Applies one submit outcome: saves partial progress at once, shows the
  // result, and auto-closes shortly after a full success.
  const applyOutcome = (outcome: SubmissionOutcome, fallbackMessage: string): boolean => {
    // Step 1 may have saved new levels even when step 2 failed; remember
    // them immediately so a retry does not resend unchanged SL/TP.
    if (outcome.savedLevels) {
      initialLevelsRef.current = outcome.savedLevels;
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
          onClose(savedSl, savedTp, savedComment);
        }
      }, 600);
      return true;
    }
    setSuccessBanner(null);
    setSubmitError(outcome.error ?? fallbackMessage);
    setIsSubmitting(false);
    return false;
  };

  const handleSubmitModify = async () => {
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
  };

  const handleSubmitClose = async () => {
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
  };

  const handleMarketOrder = async (clickedSide: 'BUY' | 'SELL') => {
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
  };

  const symbolDisplayText = formatSymbolWithDescription(position.symbol, description);
  const symbolPrefix = `${position.symbol.trim()}, `;
  const headerSubtitle = symbolDisplayText.startsWith(symbolPrefix)
    ? symbolDisplayText.slice(symbolPrefix.length).trim()
    : null;
  const volumeDelta =
    kind === 'position' && Number.isFinite(parsedVolume)
      ? computeVolumeDelta(parsedVolume, position.volume, volumeConstraints.precision)
      : { direction: 'none' as const, absDelta: 0, badgeText: null };
  const actionVolume = Number.isFinite(parsedVolume) ? parsedVolume : position.volume;
  const displayActionVolume = formatTradeVolume(actionVolume > 0 ? actionVolume : position.volume, volumeConstraints.precision);
  const tickValue = normalizePositiveFinite(position.tickValue ?? catalogMeta?.tickValue);
  const slImpact = parsedSl > 0 ? computeProtectionImpact({ side: position.side, role: 'SL', targetPrice: parsedSl, openPrice: position.openPrice, refPrice: protectionPointsRef, volume: actionVolume, digits: displayDigits, tickSize, tickValue, contractSize, symbol: position.symbol }) : null;
  const tpImpact = parsedTp > 0 ? computeProtectionImpact({ side: position.side, role: 'TP', targetPrice: parsedTp, openPrice: position.openPrice, refPrice: protectionPointsRef, volume: actionVolume, digits: displayDigits, tickSize, tickValue, contractSize, symbol: position.symbol }) : null;
  const riskReward = parsedSl > 0 && parsedTp > 0 && !slViolation && !tpViolation ? computeRiskRewardRatio({ side: position.side, anchorPrice: kind === 'pending-order' ? protectionPointsRef : (position.openPrice > 0 ? position.openPrice : protectionPointsRef), slPrice: parsedSl, tpPrice: parsedTp }) : null;
  const slViolationHint = formatConciseViolationHint(slViolation);
  const tpViolationHint = formatConciseViolationHint(tpViolation);
  const canUseProtectionPresets = hasProtectionReference && displayDigits !== null && protectionPointsRef > 0;

  const quoteStripNode = (
    <LiveQuoteStrip
      symbol={position.symbol}
      openPrice={position.openPrice}
      digits={digits}
      active={active}
      palette={palette}
    />
  );

  const modifyButtonLabel = kind === 'pending-order' ? `Update Order #${position.id} · ${position.symbol}` : `Modify #${position.id} · ${position.side} ${displayActionVolume} ${position.symbol}`;
  const closeButtonLabel = `Close #${position.id} · ${displayActionVolume} ${position.symbol}`;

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
      contractVolumeChip={formatContractVolumeChip(actionVolume, contractSize, contractUnit)}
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
      onApplySlPreset={(pips) => handleApplyProtectionPreset('SL', pips)}
      onApplyTpPreset={(pips) => handleApplyProtectionPreset('TP', pips)}
      isDirty={isDirty}
      slPointsDisplay={slPointsDisplay}
      tpPointsDisplay={tpPointsDisplay}
      slInvalid={slViolation !== null}
      tpInvalid={tpViolation !== null}
      protectionDisabled={kind === 'position' && !hasProtectionReference}
      pointsDisabled={!hasProtectionReference || digits === null}
      onSlChange={(text) => {
        setSubmitError(null);
        setDomNotice(null);
        setSlDraft(text.replace(/,/g, '.'));
      }}
      onTpChange={(text) => {
        setSubmitError(null);
        setDomNotice(null);
        setTpDraft(text.replace(/,/g, '.'));
      }}
      onClearSl={() => {
        setSubmitError(null);
        setDomNotice(null);
        setSlDraft(kind === 'position' && position.sl === 0 ? null : '');
      }}
      onClearTp={() => {
        setSubmitError(null);
        setDomNotice(null);
        setTpDraft(kind === 'position' && position.tp === 0 ? null : '');
      }}
      onStepSl={(dir) => handleStepProtection('SL', dir)}
      onStepTp={(dir) => handleStepProtection('TP', dir)}
      onSlPointsChange={handleSlPointsChange}
      onTpPointsChange={handleTpPointsChange}
      onSlFocusChange={(focused) => {
        setSlFocused(focused);
        if (!focused && kind === 'position' && position.sl === 0 && slDraft !== null && slDraft.trim() === '') {
          setSlDraft(null);
        }
      }}
      onTpFocusChange={(focused) => {
        setTpFocused(focused);
        if (!focused && kind === 'position' && position.tp === 0 && tpDraft !== null && tpDraft.trim() === '') {
          setTpDraft(null);
        }
      }}
      initialFocusProtection={initialFocusProtection}
      pendingPriceInput={pendingPriceInput}
      pendingPriceInvalid={pendingPriceViolation !== null}
      onPendingPriceChange={(text) => {
        setSubmitError(null);
        setDomNotice(null);
        setPendingPriceInput(text);
      }}
      isStopLimitOrder={isStopLimitOrder}
      pendingLimitPriceInput={pendingLimitPriceInput}
      pendingLimitPriceInvalid={pendingPriceViolation !== null}
      onPendingLimitPriceChange={(text) => {
        setSubmitError(null);
        setDomNotice(null);
        setPendingLimitPriceInput(text);
      }}
      expiryMode={expiryMode}
      expiryDateMs={expiryDateMs}
      onExpiryModeChange={(nextMode) => {
        setSubmitError(null);
        setDomNotice(null);
        setExpiryMode(nextMode);
      }}
      onExpiryDateMsChange={(ms) => {
        setSubmitError(null);
        setDomNotice(null);
        setExpiryDateMs(ms);
      }}
      commentInput={commentInput}
      onCommentChange={(text) => {
        setSubmitError(null);
        setDomNotice(null);
        setCommentInput(text.slice(0, 31));
      }}
      modifyButtonLabel={modifyButtonLabel}
      closeButtonLabel={closeButtonLabel}
      modifyDisabled={modifyDisabled}
      closeDisabled={closeDisabled}
      sellMarketDisabled={sellMarketDisabled}
      buyMarketDisabled={buyMarketDisabled}
      isSubmitting={isSubmitting}
      onSubmitModify={handleSubmitModify}
      onSubmitClose={handleSubmitClose}
      onSellByMarket={() => void handleMarketOrder('SELL')}
      onBuyByMarket={() => void handleMarketOrder('BUY')}
      errorBanner={errorBanner}
      successBanner={successBanner}
      quoteStripNode={quoteStripNode}
      hideActionDock={!isTabletLayout}
      compact={phoneLayout.isCompactPhone}
    />
  );

  const actionDockNode = (
    <ModifyPositionActionDock
      kind={kind}
      mode={mode}
      palette={palette}
      modifyButtonLabel={modifyButtonLabel}
      closeButtonLabel={closeButtonLabel}
      modifyDisabled={modifyDisabled}
      closeDisabled={closeDisabled}
      sellMarketDisabled={sellMarketDisabled}
      buyMarketDisabled={buyMarketDisabled}
      isSubmitting={isSubmitting}
      onSubmitModify={handleSubmitModify}
      onSubmitClose={handleSubmitClose}
      onSellByMarket={() => void handleMarketOrder('SELL')}
      onBuyByMarket={() => void handleMarketOrder('BUY')}
      errorBanner={errorBanner}
      successBanner={successBanner}
      compact={phoneLayout.isCompactPhone}
      isDark={isDark}
      isDirty={isDirty}
    />
  );

  const renderToolbarButton = (
    icon: ComponentProps<typeof Ionicons>['name'],
    accessibilityLabel: string,
    isActive: boolean,
    disabled: boolean,
    onPress: () => void,
  ) => (
    <FastPressable
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected: isActive }}
      style={[
        styles.toolButton,
        {
          backgroundColor: isActive ? palette.toolBtnActiveBg : palette.toolBtnBg,
          borderColor: isActive ? palette.toolBtnActiveBorder : palette.toolBtnBorder,
          opacity: disabled ? 0.4 : 1,
        },
      ]}
    >
      <Ionicons
        name={icon}
        size={18}
        color={isActive ? palette.toolBtnActiveIcon : palette.toolBtnIcon}
      />
    </FastPressable>
  );

  const fitChartButton = renderToolbarButton('refresh-outline', 'Fit chart', false, false, () => {
    triggerLightHaptic();
    setShowMiniChart(true);
    setShowGrid(true);
    setShowPriceLines(true);
    setChartResetNonce((nonce) => nonce + 1);
  });

  const chartHeight = isTabletLayout
    ? Math.round(Math.max(300, Math.min(420, windowHeight * 0.48)))
    : phoneLayout.chartHeight;

  const chartNode = showMiniChart ? (
    <MiniTickChart
      dialogKey={`${dialogKey}:${chartResetNonce}`}
      symbol={position.symbol}
      openPrice={position.openPrice}
      digits={digits}
      active={active}
      showGrid={showGrid}
      showPriceLines={showPriceLines}
      palette={palette}
      height={chartHeight}
      borderless
      isDark={isDark}
      slPrice={mode === 'modify' && parsedSl > 0 ? parsedSl : undefined}
      tpPrice={mode === 'modify' && parsedTp > 0 ? parsedTp : undefined}
    />
  ) : null;

  const domNode = showDom ? (
    <MiniMarketDepth
      symbol={position.symbol}
      openPrice={position.openPrice}
      digits={digits}
      contractSize={contractSize}
      active={active}
      palette={palette}
      onTradeButtonPress={handleDomTradePress}
      compact={width < 430}
      borderless
    />
  ) : null;

  const showBothPanels = showMiniChart && showDom;
  const isSideBySideDom = width >= 560 && showBothPanels;

  // Keep MiniTickChart under one stable View parent regardless of showDom so
  // toggling Market Depth never remounts the chart or clears its 60-tick buffer.
  const chartDomNode =
    showMiniChart || showDom ? (
      <View style={isSideBySideDom ? styles.rowPanels : styles.stackedPanels}>
        {showMiniChart ? (
          <View style={isSideBySideDom ? styles.panelFlex : styles.panelFull}>
            {chartNode}
          </View>
        ) : null}
        {showDom ? (
          <View
            style={[
              isSideBySideDom ? styles.domColumn : styles.panelFull,
              showBothPanels
                ? isSideBySideDom
                  ? { borderLeftWidth: 1, borderLeftColor: palette.chartBorder }
                  : { borderTopWidth: 1, borderTopColor: palette.chartBorder }
                : null,
            ]}
          >
            {domNode}
          </View>
        ) : null}
      </View>
    ) : null;

  // Institutional position context strip shown above the terminal chart card.
  const contextStripNode = (
    <PositionContextStrip
      kind={kind}
      position={position}
      digits={displayDigits}
      liveMarketPrice={liveReferencePrice}
      hasSl={parsedSl > 0}
      hasTp={parsedTp > 0}
      palette={palette}
      isDark={isDark}
      compact={phoneLayout.isCompactPhone}
    />
  );

  // Clean bordered terminal card holding the live tick chart with zero dead toolbar band above it.
  const terminalCardNode = (
    <View
      style={[
        { borderRadius: 16, backgroundColor: palette.chartBg },
        !isDark
          ? {
              shadowColor: '#0F172A',
              shadowOpacity: 0.08,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }
          : null,
      ]}
    >
      <View style={[styles.terminalCard, { borderColor: palette.chartBorder, backgroundColor: palette.chartBg }]}>
        {chartDomNode}
      </View>
    </View>
  );

  const headerNode = (
    <View
      style={[
        styles.header,
        {
          backgroundColor: palette.headerBg,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: palette.headerBorder,
        },
      ]}
    >
      <View style={styles.headerLeft}>
        <FastPressable
          disabled={isSubmitting}
          onPress={handleRequestClose}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Back"
          accessibilityState={{ disabled: isSubmitting }}
          style={[
            styles.backButton,
            {
              backgroundColor: palette.toolBtnBg,
              borderColor: palette.toolBtnBorder,
              borderWidth: 1,
              borderRadius: 18,
              opacity: isSubmitting ? 0.45 : 1,
            },
          ]}
        >
          <Ionicons name="arrow-back" size={19} color={palette.titleText} />
        </FastPressable>
      </View>
      <View style={styles.headerTitleBlock}>
        <View style={styles.headerSymbolRow}>
          {hasRawTick ? (
            <View
              style={[
                styles.liveDot,
                { backgroundColor: palette.statusLiveDot },
              ]}
            />
          ) : null}
          <Text
            numberOfLines={1}
            style={[
              styles.headerSymbol,
              { color: palette.titleText },
            ]}
          >
            {position.symbol.trim().toUpperCase()}
          </Text>
        </View>
        {headerSubtitle ? (
          <Text
            numberOfLines={1}
            style={[
              styles.headerSubtitle,
              { color: palette.metaText },
            ]}
          >
            {headerSubtitle}
          </Text>
        ) : null}
      </View>
      <View style={styles.headerActions}>
        {fitChartButton}
      </View>
    </View>
  );

  return (
    <View
      style={[
        styles.sheet,
        { backgroundColor: palette.sheetBg },
        isTabletLayout
          ? {
              maxWidth: 860,
              width: '96%',
              alignSelf: 'center' as const,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: palette.sheetBorder,
              borderTopColor: palette.sheetTopBorder,
              marginVertical: 16,
              shadowColor: '#000000',
              shadowOpacity: isDark ? 0.45 : 0.16,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 12 },
              elevation: 12,
            }
          : {
              borderRadius: 0,
              borderWidth: 0,
            },
      ]}
    >
      {headerNode}
      {isTabletLayout ? (
        <View style={styles.tabletBody}>
          <View
            style={[
              styles.tabletLeft,
              { maxWidth: showDom ? 460 : 400 },
            ]}
          >
            {contextStripNode}
            {terminalCardNode}
          </View>
          <ScrollView
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            style={styles.tabletRight}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(effectiveBottomInset, 18) },
            ]}
          >
            {formNode}
          </ScrollView>
        </View>
      ) : (
        <View style={styles.phoneBody}>
          <ScrollView
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            showsVerticalScrollIndicator={false}
            style={styles.flexOne}
            contentContainerStyle={[
              styles.scrollContent,
              phoneLayout.isCompactPhone && styles.scrollContentCompact,
            ]}
          >
            {contextStripNode}
            {terminalCardNode}
            {formNode}
          </ScrollView>
          <View
            style={[
              styles.phoneFooterDock,
              phoneLayout.isCompactPhone && styles.phoneFooterDockCompact,
              {
                backgroundColor: palette.dockBg,
                borderTopColor: palette.dockTopBorder,
                paddingBottom: phoneLayout.footerBottomPadding,
              },
              Platform.OS === 'ios' && !isDark
                ? {
                    shadowColor: '#0F172A',
                    shadowOpacity: 0.08,
                    shadowRadius: 10,
                    shadowOffset: { width: 0, height: -3 },
                  }
                : null,
            ]}
          >
            {actionDockNode}
          </View>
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

  return (
    <Modal
      visible={isOpen && Boolean(position)}
      transparent
      animationType="slide"
      {...OVERLAY_MODAL_PROPS}
      onRequestClose={handleRequestClose}
    >
      <View
        style={[
          styles.backdrop,
          { backgroundColor: isTabletModal ? palette.backdrop : palette.sheetBg },
        ]}
      >
        <SafeAreaView
          edges={['top', 'left', 'right']}
          style={[styles.flexOne, { backgroundColor: isTabletModal ? 'transparent' : palette.sheetBg }]}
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
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 6,
    gap: 8,
  },
  headerTitleBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  headerSymbol: {
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.25,
    includeFontPadding: false,
  },
  headerSubtitle: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    includeFontPadding: false,
  },
  headerLeft: {
    width: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  headerActions: {
    width: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSymbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  terminalCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  toolButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 1,
  },
  scrollContent: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 18,
    gap: 12,
  },
  scrollContentCompact: {
    paddingTop: 8,
    paddingBottom: 12,
    gap: 10,
  },
  phoneBody: {
    flex: 1,
  },
  phoneFooterDock: {
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  phoneFooterDockCompact: {
    paddingTop: 8,
  },
  stackedPanels: {
    gap: 0,
  },
  rowPanels: {
    flexDirection: 'row',
    gap: 0,
    alignItems: 'stretch',
  },
  panelFlex: {
    flex: 1,
    minWidth: 0,
  },
  panelFull: {
    width: '100%',
  },
  domColumn: {
    width: 196,
  },
  tabletBody: {
    flex: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 12,
  },
  tabletLeft: {
    flex: 1,
    gap: 12,
  },
  tabletRight: {
    flex: 1,
    minWidth: 0,
  },
});
