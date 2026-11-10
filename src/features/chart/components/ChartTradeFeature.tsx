import { PendingExpirationPicker } from '../../trade/PendingOrderFields';
import { PriceDragControl } from '../../trade/PriceDragControl';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { useTheme } from '../../../ui/theme/useTheme';
import {
  type LayoutChangeEvent, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { CHART_ORDER_TYPES, getChartOrderSide, isPendingChartOrderType } from '../chartTradeOrderUtils';
import { COMPACT_TRADE_FOOTER_ROW_HEIGHT } from './ChartTradeButtonsFeature/styles';
import {
  resolveChartTradeSheetFrameHeight,
  resolveFooterTradeDockBottom,
  shouldRenderChartTradeSheetBody,
  shouldShowChartTradeSheetHandle,
  shouldShowChartTradeSheetMarketExecutionButtons,
} from '../chartTradeInteractionUtils';
import { LiveOrderTickExecutionGraph } from '../../trade/OrderTickExecutionGraph';
import { isPendingOrderPlacementBackendLocked, isPendingOrderTypeBackendLocked } from '../../trade/tradeBackendCapabilities';
import { getActiveSltpUnavailableMessage } from '../../trade/tradeBackendCapabilities';
import { PENDING_ORDER_PREVIEW_MESSAGE } from '../../../config/pendingOrderAvailability';
import { useTranslation } from '../../../i18n/useTranslation';
import { ChartTradeSheetPortal } from '../../../ui/navigation/ChartTradeSheetPortal';

const FOOTER_LOT_PICKER_BASE_OFFSET = 54;
const FOOTER_TRADE_DOCK_ANDROID_BOTTOM_SAFE_GAP = 12;
const INLINE_FOOTER_TRADE_ROW_RESERVE_STYLE = { height: COMPACT_TRADE_FOOTER_ROW_HEIGHT };

type TradeFeatureComponents = {
  LiveQuotePairHeader: React.ComponentType<any>;
  LiveTradeButtons: React.ComponentType<any>;
  PendingOrderPreviewChart: React.ComponentType<any>;
  ChartTradeVolumeSlider: React.ComponentType<any>;
  ChartFooterLotPicker: React.ComponentType<any>;
};

function ChartTradeSheetHeaderActions({
  styles,
  colors,
  sheet,
  handlers,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  sheet: any;
  handlers: any;
}) {
  const { t } = useTranslation();
  const slEnabled = !!sheet.chartTradeSlEnabled;
  const tpEnabled = !!sheet.chartTradeTpEnabled;
  const isDirectMarketProtection = !!sheet.chartDirectProtectionActive;
  const selectionRequired =
    !isDirectMarketProtection &&
    !isPendingChartOrderType(sheet.chartTradeOrderType) &&
    (
      !!sheet.chartPositionSelectionInvalid ||
      (
        Array.isArray(sheet.chartPositionCandidates) &&
        sheet.chartPositionCandidates.length > 1 &&
        !sheet.chartSelectedPositionTicket
      )
    );
  const protectionControlsDisabled =
    !!sheet.chartProtectionBackendLocked || selectionRequired;
  return (
    <View style={styles.chartTradeQuickActions}>
      <Pressable
        style={[
          styles.chartTradeQuickChip,
          styles.chartTradeQuickChipSl,
          slEnabled && styles.chartTradeQuickChipSlActive,
          protectionControlsDisabled && { opacity: 0.5 },
        ]}
        onPress={() => handlers.onToggleStopLevel('sl')}
        disabled={protectionControlsDisabled}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={t('Stop Loss')}
        accessibilityState={{ selected: slEnabled, disabled: protectionControlsDisabled }}
      >
        <Text style={[styles.chartTradeQuickChipText, slEnabled && styles.chartTradeQuickChipTextActive]}>
          SL
        </Text>
      </Pressable>
      <Pressable
        style={[
          styles.chartTradeQuickChip,
          styles.chartTradeQuickChipTp,
          tpEnabled && styles.chartTradeQuickChipTpActive,
          protectionControlsDisabled && { opacity: 0.5 },
        ]}
        onPress={() => handlers.onToggleStopLevel('tp')}
        disabled={protectionControlsDisabled}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={t('Take Profit')}
        accessibilityState={{ selected: tpEnabled, disabled: protectionControlsDisabled }}
      >
        <Text style={[styles.chartTradeQuickChipText, tpEnabled && styles.chartTradeQuickChipTextActive]}>
          TP
        </Text>
      </Pressable>
      <Pressable
        style={styles.chartTradeQuickExpandButton}
        onPress={handlers.onToggleSheetMode}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={
          sheet.chartTradeSheetMode === 'expanded' ? t('Collapse trade panel') : t('Expand trade panel')
        }
      >
        <Ionicons
          name={sheet.chartTradeSheetMode === 'expanded' ? 'chevron-down' : 'arrow-forward'}
          size={20}
          color={colors.blue}
        />
      </Pressable>
    </View>
  );
}

type ChartTradeSheetContentProps = {
  components: TradeFeatureComponents;
  styles: any;
  isDark: boolean;
  colors: {
    blue: string;
    textMuted: string;
    sellPrimary: string;
  };
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  handlers: any;
  tabs: {
    scrollRef?: React.RefObject<ScrollView | null>;
  };
  sheetScrollRef?: React.RefObject<ScrollView | null>;
};

function ChartTradeVolumeSection({
  ChartTradeVolumeSlider,
  styles,
  colors,
  sheet,
  handlers,
  useMtPendingTradeSheetLayout,
}: {
  ChartTradeVolumeSlider: React.ComponentType<any>;
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  sheet: any;
  handlers: any;
  useMtPendingTradeSheetLayout: boolean;
}) {
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const panelColor = T.glass2 ?? '#1E1E1E';
  const softColor = T.glass1 ?? '#141414';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';

  const isMarginMode = sheet.chartTradeVolumeDisplayMode === 'margin';
  const primaryMetricLabel = isMarginMode ? t('Lots') : t('Margin');
  const primaryMetricValue = isMarginMode
    ? sheet.passiveLotDisplay
    : `${sheet.chartTradeMarginEstimate} ${sheet.accountCurrency}`;
  const secondaryMetricLabel = isMarginMode ? t('Max') : t('Balance');
  const secondaryMetricValue = isMarginMode
    ? sheet.chartTradeMaxVolumeDisplay
    : `${sheet.accountBalance} ${sheet.accountCurrency}`;

  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdIntervalRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const latestVolRef = React.useRef<number>(Number(sheet.tradeVolume) || 0.01);
  React.useEffect(() => {
    const vol = Number(sheet.tradeVolume);
    if (Number.isFinite(vol) && vol > 0) {
      latestVolRef.current = vol;
    }
  }, [sheet.tradeVolume]);

  const stopVolumeHold = React.useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  }, []);

  React.useEffect(() => () => stopVolumeHold(), [stopVolumeHold]);

  const stepVolumeBy = React.useCallback((direction: -1 | 1, stepMult = 1) => {
    const baseStep = Number(sheet.tradeVolumeBounds?.stepVolume) > 0 ? Number(sheet.tradeVolumeBounds.stepVolume) : 0.01;
    const minVol = Number(sheet.tradeVolumeBounds?.minVolume) > 0 ? Number(sheet.tradeVolumeBounds.minVolume) : 0.01;
    const maxVol = Number(sheet.tradeVolumeBounds?.maxVolume) > 0 ? Number(sheet.tradeVolumeBounds.maxVolume) : 100;
    const decimals = Number.isFinite(Number(sheet.tradeVolumeBounds?.decimals)) ? Number(sheet.tradeVolumeBounds.decimals) : 2;
    const factor = Math.pow(10, Math.max(0, decimals));
    const current = latestVolRef.current > 0 ? latestVolRef.current : minVol;
    const next = Math.min(maxVol, Math.max(minVol, Math.round((current + direction * baseStep * stepMult) * factor) / factor));
    latestVolRef.current = next;
    handlers.onChangeTradeVolume?.(next);
  }, [handlers, sheet.tradeVolumeBounds]);

  const startVolumeHold = React.useCallback((direction: -1 | 1) => {
    stopVolumeHold();
    stepVolumeBy(direction, 1);
    let ticks = 0;
    holdTimerRef.current = setTimeout(() => {
      holdIntervalRef.current = setInterval(() => {
        ticks += 1;
        const mult = ticks > 18 ? 5 : ticks > 8 ? 2 : 1;
        stepVolumeBy(direction, mult);
      }, 45);
    }, 220);
  }, [stepVolumeBy, stopVolumeHold]);

  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          minHeight: 46,
          borderRadius: 10,
          borderWidth: 1,
          borderColor,
          backgroundColor: panelColor,
          flexDirection: 'row',
          alignItems: 'center',
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            flex: 1,
            paddingHorizontal: 12,
            paddingVertical: 5,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <Text style={{ color: textMuted, fontSize: 12, fontWeight: '600' }}>{t('Volume')}</Text>
          <View
            style={{
              height: 30,
              borderRadius: 7,
              borderWidth: 1,
              borderColor,
              backgroundColor: softColor,
              flexDirection: 'row',
              alignItems: 'center',
              overflow: 'hidden',
            }}
          >
            <Pressable
              onPressIn={() => startVolumeHold(-1)}
              onPressOut={stopVolumeHold}
              accessibilityRole="button"
              accessibilityLabel="Decrease Volume"
              unstable_pressDelay={0}
              style={{
                width: 28,
                height: 30,
                borderRightWidth: 1,
                borderRightColor: borderColor,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: textSub, fontSize: 15, fontWeight: '600', lineHeight: 17 }}>−</Text>
            </Pressable>
            <TextInput
              style={{
                minWidth: 56,
                height: 30,
                paddingHorizontal: 6,
                paddingVertical: 0,
                color: textColor,
                textAlign: 'center',
                fontSize: 14,
                fontWeight: '700',
                fontVariant: ['tabular-nums'],
              }}
              value={sheet.chartTradeVolumeInputFocused ? sheet.chartTradeVolumeDraft : sheet.chartTradeVolumePrimaryDisplay}
              onFocus={handlers.onFocusTradeVolumeInput}
              onChangeText={handlers.onChangeTradeVolumeDraft}
              onBlur={handlers.onBlurTradeVolumeDraft}
              onEndEditing={handlers.onEndTradeVolumeDraft}
              keyboardType="decimal-pad"
              returnKeyType="done"
              selectTextOnFocus
              showSoftInputOnFocus
              onSubmitEditing={handlers.onSubmitTradeVolumeDraft}
              placeholder={sheet.passiveLotDisplay}
              placeholderTextColor="#94A3B8"
            />
            <Pressable
              onPressIn={() => startVolumeHold(1)}
              onPressOut={stopVolumeHold}
              accessibilityRole="button"
              accessibilityLabel="Increase Volume"
              unstable_pressDelay={0}
              style={{
                width: 28,
                height: 30,
                borderLeftWidth: 1,
                borderLeftColor: borderColor,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: textSub, fontSize: 15, fontWeight: '600', lineHeight: 17 }}>+</Text>
            </Pressable>
          </View>
        </View>
        <View style={{ width: 1, height: 24, backgroundColor: borderColor }} />
        <Pressable
          style={{
            paddingHorizontal: 12,
            paddingVertical: 5,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
          }}
          onPress={(event) => {
            event.stopPropagation?.();
            handlers.onToggleTradeVolumeDisplayMode();
          }}
          hitSlop={8}
          unstable_pressDelay={0}
        >
          <Text
            style={{ color: textColor, fontSize: 13, fontWeight: '700' }}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {t(sheet.chartTradeVolumeInputFocused ? 'Lots' : sheet.chartTradeVolumeModeLabel)}
          </Text>
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              borderWidth: 1,
              borderColor,
              backgroundColor: softColor,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View style={styles.chartTradeStepperLaunchIconStack}>
              <Ionicons name="chevron-up" size={10} color={textMuted} />
              <Ionicons name="chevron-down" size={10} color={textMuted} />
            </View>
          </View>
        </Pressable>
      </View>

      <View
        style={{
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1,
          borderColor,
          backgroundColor: panelColor,
        }}
      >
        <ChartTradeVolumeSlider
          styles={styles}
          value={sheet.tradeVolume}
          bounds={sheet.tradeVolumeBounds}
          onChange={handlers.onChangeTradeVolume}
        />
      </View>

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderRadius: 10,
          borderWidth: 1,
          borderColor,
          backgroundColor: panelColor,
          minHeight: 44,
          overflow: 'hidden',
        }}
      >
        <View style={{ flex: 1, paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Text style={{ color: textMuted, fontSize: 10, fontWeight: '600' }} numberOfLines={1}>
            {primaryMetricLabel}
          </Text>
          <Text style={{ color: textColor, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>
            {primaryMetricValue}
          </Text>
        </View>
        <View style={{ width: 1, height: 24, backgroundColor: borderColor }} />
        <View style={{ flex: 1, paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Text style={{ color: textMuted, fontSize: 10, fontWeight: '600' }} numberOfLines={1}>
            {secondaryMetricLabel}
          </Text>
          <Text style={{ color: textColor, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>
            {secondaryMetricValue}
          </Text>
        </View>
        <View style={{ width: 1, height: 24, backgroundColor: borderColor }} />
        <View style={{ flex: 1, paddingHorizontal: 8, paddingVertical: 5, alignItems: 'center', justifyContent: 'center', gap: 1 }}>
          <Text style={{ color: textMuted, fontSize: 10, fontWeight: '600' }} numberOfLines={1}>
            {t('Free Margin')}
          </Text>
          <Text style={{ color: textColor, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>
            {sheet.accountFreeMargin} {sheet.accountCurrency}
          </Text>
        </View>
      </View>
    </View>
  );
}

function ChartTradeStopLevelsSection({
  styles,
  colors,
  symbolHeader,
  sheet,
  handlers,
  useMtPendingTradeSheetLayout,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  symbolHeader: { displayDecimals: number };
  sheet: any;
  handlers: any;
  useMtPendingTradeSheetLayout: boolean;
}) {
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const panelBg = T.glass2 ?? '#1E1E1E';
  const softBg = T.glass1 ?? '#141414';

  const slEnabled = !!sheet.chartTradeSlEnabled;
  const tpEnabled = !!sheet.chartTradeTpEnabled;
  const showStopControls = slEnabled || tpEnabled;
  const isDirectMarketProtection = !!sheet.chartDirectProtectionActive;
  const modifyPhase = String(sheet.chartModifyTicketState?.phase ?? 'idle');
  const modifyAttemptActive = sheet.chartModifyTicketState?.activeAttemptId !== undefined;
  const positionCandidates = Array.isArray(sheet.chartPositionCandidates)
    ? sheet.chartPositionCandidates
    : [];
  const positionSelectionRequired =
    !isDirectMarketProtection &&
    !isPendingChartOrderType(sheet.chartTradeOrderType) &&
    (
      !!sheet.chartPositionSelectionInvalid ||
      (positionCandidates.length > 1 && !sheet.chartSelectedPositionTicket)
    );
  const protectionCapabilityLocked = !!sheet.chartProtectionBackendLocked;
  const modifyRateLimited = !!sheet.chartModifyRateLimited;
  const protectionControlsDisabled =
    protectionCapabilityLocked || positionSelectionRequired || modifyRateLimited;
  const protectionStatus = protectionCapabilityLocked
    ? t('Unavailable')
    : modifyRateLimited
      ? t('Rate limited')
      : positionSelectionRequired
        ? t('Select position')
        : modifyPhase === 'pending'
          ? t('Saving')
          : modifyPhase === 'reconciling' && modifyAttemptActive
            ? t('Confirming')
            : modifyPhase === 'unknown'
              ? t('Outcome unknown')
              : modifyPhase === 'changed_elsewhere'
                ? t('Changed elsewhere')
                : modifyPhase === 'position_unavailable'
                  ? t('Unavailable')
                  : modifyPhase === 'rejected'
                    ? t('Not saved')
                    : modifyPhase === 'saved'
                      ? t('Saved')
                      : showStopControls
                        ? t('Active')
                        : t('Off');
  const showPositionSelector =
    !isDirectMarketProtection &&
    !isPendingChartOrderType(sheet.chartTradeOrderType) &&
    (positionCandidates.length > 0 || !!sheet.chartPositionSelectionInvalid);

  const handleStepStop = (kind: 'sl' | 'tp', direction: -1 | 1) => {
    if (protectionControlsDisabled) return;
    if (typeof handlers.onStepStopLevel === 'function') {
      handlers.onStepStopLevel(kind, direction);
      return;
    }
    const enabled = kind === 'sl' ? slEnabled : tpEnabled;
    if (!enabled) {
      handlers.onToggleStopLevel?.(kind);
    } else if (kind === 'sl') {
      handlers.onOpenSlStepper?.();
    } else {
      handlers.onOpenTpStepper?.();
    }
  };

  return (
    <>
      {showPositionSelector ? (
        <View style={[styles.chartTradePositionSelector, { paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: borderColor }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
            <Text style={styles.chartTradeProtectionEyebrow}>{t('Position')}</Text>
            {modifyPhase !== 'idle' ? (
              <Text style={{ color: textMuted, fontSize: 11, fontWeight: '600' }}>{protectionStatus}</Text>
            ) : null}
          </View>
          <View style={styles.chartTradePositionSelectorList}>
            {positionCandidates.map((position: any) => {
              const ticket = String(position.id);
              const selected = String(sheet.chartSelectedPositionTicket ?? '') === ticket;
              return (
                <Pressable
                  key={ticket}
                  style={[
                    styles.chartTradePositionSelectorItem,
                    selected && styles.chartTradePositionSelectorItemSelected,
                  ]}
                  onPress={() => handlers.onSelectPositionTicket(ticket)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${t('Position')} ${ticket}`}
                >
                  <Text
                    style={[
                      styles.chartTradePositionSelectorTicket,
                      selected && styles.chartTradePositionSelectorTicketSelected,
                    ]}
                    numberOfLines={1}
                  >
                    #{ticket} {String(position.side ?? '').toUpperCase()}
                  </Text>
                  <Text style={styles.chartTradePositionSelectorMeta} numberOfLines={1}>
                    {Number(position.volume ?? 0).toFixed(2)} @ {formatBackendPrice(position.openPrice ?? 0)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {sheet.chartPositionSelectionInvalid ? (
            <Text style={styles.chartTradePositionSelectorError}>
              {t('The selected position is no longer available. Select another ticket.')}
            </Text>
          ) : positionCandidates.length > 1 && !sheet.chartSelectedPositionTicket ? (
            <Text style={styles.chartTradePositionSelectorError}>
              {t('Select the exact position ticket before changing SL/TP.')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {protectionCapabilityLocked ? (
        <Text style={[styles.chartTradePositionSelectorError, { paddingHorizontal: 12, paddingVertical: 6 }]} accessibilityRole="alert">
          {t(getActiveSltpUnavailableMessage())}
        </Text>
      ) : null}

      {/* Stop Loss Card */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 46,
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1,
          borderColor,
          backgroundColor: panelBg,
          gap: 10,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              color: textColor,
              fontSize: 13,
              fontWeight: '600',
              letterSpacing: 0.1,
            }}
          >
            {t('Stop Loss')}
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            width: 174,
            height: 34,
            borderRadius: 7,
            borderWidth: 1,
            borderColor,
            backgroundColor: softBg,
            overflow: 'hidden',
          }}
        >
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('sl', -1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Decrease ${t('Stop Loss')}`}
            style={{
              width: 32,
              height: 34,
              borderRightWidth: 1,
              borderRightColor: borderColor,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.45 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>−</Text>
          </Pressable>
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={handlers.onOpenSlStepper}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={t('Stop Loss')}
            style={{
              flex: 1,
              height: 34,
              paddingHorizontal: 4,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{
                color: slEnabled && sheet.chartTradeSlPrice > 0 ? textColor : textMuted,
                fontSize: 14,
                fontWeight: '700',
                fontVariant: ['tabular-nums'],
              }}
            >
              {slEnabled && sheet.chartTradeSlPrice > 0 ? formatBackendPrice(sheet.chartTradeSlPrice) : t('Not set')}
            </Text>
          </Pressable>
          {slEnabled && sheet.chartTradeSlPrice > 0 ? (
            <Pressable
              disabled={protectionControlsDisabled}
              onPress={() => handlers.onToggleStopLevel?.('sl')}
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={`Clear ${t('Stop Loss')}`}
              style={{
                width: 22,
                height: 34,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: protectionControlsDisabled ? 0.3 : 0.8,
              }}
            >
              <Text style={{ color: textMuted, fontSize: 14, fontWeight: '700' }}>×</Text>
            </Pressable>
          ) : null}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('sl', 1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Increase ${t('Stop Loss')}`}
            style={{
              width: 32,
              height: 34,
              borderLeftWidth: 1,
              borderLeftColor: borderColor,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.45 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>+</Text>
          </Pressable>
        </View>
      </View>

      {/* Take Profit Card */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 46,
          paddingHorizontal: 12,
          paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1,
          borderColor,
          backgroundColor: panelBg,
          gap: 10,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              color: textColor,
              fontSize: 13,
              fontWeight: '600',
              letterSpacing: 0.1,
            }}
          >
            {t('Take Profit')}
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            width: 174,
            height: 34,
            borderRadius: 7,
            borderWidth: 1,
            borderColor,
            backgroundColor: softBg,
            overflow: 'hidden',
          }}
        >
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('tp', -1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Decrease ${t('Take Profit')}`}
            style={{
              width: 32,
              height: 34,
              borderRightWidth: 1,
              borderRightColor: borderColor,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.45 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>−</Text>
          </Pressable>
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={handlers.onOpenTpStepper}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={t('Take Profit')}
            style={{
              flex: 1,
              height: 34,
              paddingHorizontal: 4,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{
                color: tpEnabled && sheet.chartTradeTpPrice > 0 ? textColor : textMuted,
                fontSize: 14,
                fontWeight: '700',
                fontVariant: ['tabular-nums'],
              }}
            >
              {tpEnabled && sheet.chartTradeTpPrice > 0 ? formatBackendPrice(sheet.chartTradeTpPrice) : t('Not set')}
            </Text>
          </Pressable>
          {tpEnabled && sheet.chartTradeTpPrice > 0 ? (
            <Pressable
              disabled={protectionControlsDisabled}
              onPress={() => handlers.onToggleStopLevel?.('tp')}
              unstable_pressDelay={0}
              accessibilityRole="button"
              accessibilityLabel={`Clear ${t('Take Profit')}`}
              style={{
                width: 22,
                height: 34,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: protectionControlsDisabled ? 0.3 : 0.8,
              }}
            >
              <Text style={{ color: textMuted, fontSize: 14, fontWeight: '700' }}>×</Text>
            </Pressable>
          ) : null}
          <Pressable
            disabled={protectionControlsDisabled}
            onPress={() => handleStepStop('tp', 1)}
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={`Increase ${t('Take Profit')}`}
            style={{
              width: 32,
              height: 34,
              borderLeftWidth: 1,
              borderLeftColor: borderColor,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: protectionControlsDisabled ? 0.45 : 1,
            }}
          >
            <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>+</Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}

function ChartTradeSheetContent({
  components,
  styles,
  isDark,
  colors,
  symbolHeader,
  sheet,
  handlers,
  tabs,
  sheetScrollRef,
}: ChartTradeSheetContentProps) {
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const panelColor = T.glass2 ?? '#1E1E1E';
  const softColor = T.glass1 ?? '#141414';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';
  const {
    LiveTradeButtons,
    ChartTradeVolumeSlider,
  } = components;
  const useMtPendingTradeSheetLayout = sheet.useMtPendingTradeSheetLayout;
  const shouldShowMarketExecutionButtons = shouldShowChartTradeSheetMarketExecutionButtons({
    chartTradeOrderType: sheet.chartTradeOrderType,
    showInlineFooterWhileSheetOpen: !!sheet.showInlineFooterWhileSheetOpen,
  });
  const stopsTargetExistingPosition = !!sheet.chartStopsTargetExistingPosition;
  const disablePendingTradePlaceButton =
    isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) || sheet.disablePendingTradePlaceButton;
  const priceStep = (sheet.chartProtectionTickSize && sheet.chartProtectionTickSize > 0)
    ? sheet.chartProtectionTickSize
    : ((sheet.chartPointSize && sheet.chartPointSize > 0) ? sheet.chartPointSize * 10 : 0.01);
  const priceDecimals = Math.max(0, symbolHeader.displayDecimals ?? 2);
  const priceFactor = Math.pow(10, priceDecimals);
  const stepTriggerPrice = (direction: -1 | 1) => {
    if (sheet.chartPendingOrderSubmitting) return;
    const base = sheet.chartTradePrice > 0
      ? sheet.chartTradePrice
      : (sheet.chartBid > 0 ? sheet.chartBid : priceStep * 100);
    const next = Math.max(priceStep, Math.round((base + direction * priceStep) * priceFactor) / priceFactor);
    handlers.onDragPrice?.(next);
  };
  const stepStopLimitPrice = (direction: -1 | 1) => {
    if (sheet.chartPendingOrderSubmitting) return;
    const base = sheet.chartTradeStopLimitPrice > 0
      ? sheet.chartTradeStopLimitPrice
      : (sheet.chartTradePrice > 0 ? sheet.chartTradePrice : priceStep * 100);
    const next = Math.max(priceStep, Math.round((base + direction * priceStep) * priceFactor) / priceFactor);
    handlers.onDragStopLimitPrice?.(next);
  };

  return (
    <>
      {sheet.showChartTradeSheetHeader ? (
        <View
          style={[
            styles.chartTradeSheetHeader,
            useMtPendingTradeSheetLayout && styles.chartTradeSheetHeaderPending,
          ]}
        >
          {/* Open from the first accepted touch so the already-preloaded symbol
              picker begins moving before a normal release-based press fires. */}
          <View style={styles.chartTradeSheetSymbolBlock}>
            <Pressable
              style={styles.chartTradeSheetSymbolButton}
              hitSlop={0}
              pressRetentionOffset={0}
              onPress={handlers.onOpenSymbolPicker}
              activateOnPressIn
              activateOnTouchStart
              latencyLabel="chart.symbolPicker.open"
              unstable_pressDelay={0}
            >
              <View style={styles.chartTradeSheetSymbolRow}>
                <Text style={styles.chartTradeSheetSymbolText} numberOfLines={1} adjustsFontSizeToFit>
                  {symbolHeader.displaySymbol}
                </Text>
                <Ionicons name="chevron-down" size={12} color={colors.textMuted} />
              </View>
              <Text style={styles.chartTradeSheetSymbolMeta} numberOfLines={1} adjustsFontSizeToFit>
                {symbolHeader.symbolName}
              </Text>
            </Pressable>
          </View>
          <ChartTradeSheetHeaderActions
            styles={styles}
            colors={colors}
            sheet={sheet}
            handlers={handlers}
          />
        </View>
      ) : null}

      <ScrollView
        ref={tabs.scrollRef}
        horizontal
        nestedScrollEnabled
        directionalLockEnabled
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={[
          styles.chartTradeTypeTabsScroll,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsScrollPending,
        ]}
        contentContainerStyle={[
          styles.chartTradeTypeTabs,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsPending,
        ]}
      >
        {CHART_ORDER_TYPES.map((option) => {
          const active = option === sheet.chartTradeOrderType;
          const isMarketExecution = option === 'Market Execution';
          const isBackendLocked = isPendingOrderTypeBackendLocked(option);
          return (
            <Pressable
              key={option}
              hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
              style={[
                styles.chartTradeTypeTab,
                useMtPendingTradeSheetLayout && styles.chartTradeTypeTabPending,
                useMtPendingTradeSheetLayout && isMarketExecution && styles.chartTradeTypeTabPendingMarketExecution,
                active && styles.chartTradeTypeTabActive,
                useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabPendingActive,
                isBackendLocked && styles.chartTradeTypeTabLocked,
              ]}
              disabled={isBackendLocked}
              accessibilityRole="button"
              accessibilityLabel={isBackendLocked ? `${t(option)}. ${t('Locked')}` : t(option)}
              accessibilityState={{ selected: active, disabled: isBackendLocked }}
              onPress={() => handlers.onSelectOrderType(option)}
              unstable_pressDelay={0}
            >
              <Text
                style={[
                  styles.chartTradeTypeTabText,
                  useMtPendingTradeSheetLayout && styles.chartTradeTypeTabTextPending,
                  useMtPendingTradeSheetLayout
                  && isMarketExecution
                  && styles.chartTradeTypeTabTextPendingMarketExecution,
                  active && styles.chartTradeTypeTabTextActive,
                  useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabTextPendingActive,
                  active && !isMarketExecution && {
                    color: getChartOrderSide(option) === 'sell' ? colors.sellPrimary : colors.blue,
                  },
                  isBackendLocked && styles.chartTradeTypeTabTextLocked,
                ]}
                numberOfLines={1}
              >
                {t(option)}
              </Text>
              {isBackendLocked ? (
                <Ionicons name="lock-closed" size={13} color={colors.textMuted} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.chartTradeSheetBody, useMtPendingTradeSheetLayout && styles.chartTradeSheetBodyPending]}>
        <ChartTradeVolumeSection
          ChartTradeVolumeSlider={ChartTradeVolumeSlider}
          styles={styles}
          colors={colors}
          sheet={sheet}
          handlers={handlers}
          useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
        />

        {/* Spaced Order Parameter Cards */}
        <View style={{ gap: 8 }}>
          {/* Live Bid / Ask Card */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              minHeight: 40,
              borderRadius: 10,
              borderWidth: 1,
              borderColor,
              backgroundColor: panelColor,
              paddingHorizontal: 12,
              paddingVertical: 6,
            }}
          >
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 12 }}>
              <Text style={{ color: textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.2 }}>{t('Bid')}</Text>
              <Text numberOfLines={1} style={{ color: textColor, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                {sheet.chartBid > 0 ? formatBackendPrice(sheet.chartBid) : '—'}
              </Text>
            </View>
            <View style={{ width: 1, height: 16, backgroundColor: borderColor }} />
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12 }}>
              <Text style={{ color: textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.2 }}>{t('Ask')}</Text>
              <Text numberOfLines={1} style={{ color: textColor, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                {sheet.chartAsk > 0 ? formatBackendPrice(sheet.chartAsk) : '—'}
              </Text>
            </View>
          </View>

          {isPendingChartOrderType(sheet.chartTradeOrderType) ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                minHeight: 46,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 10,
                borderWidth: 1,
                borderColor,
                backgroundColor: panelColor,
                gap: 10,
              }}
            >
              <Text style={{ color: textColor, fontSize: 13, fontWeight: '600', letterSpacing: 0.1 }}>
                {t('Trigger Price')}
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  width: 174,
                  height: 34,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor,
                  backgroundColor: softColor,
                  overflow: 'hidden',
                }}
              >
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepTriggerPrice(-1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Decrease ${t('Trigger Price')}`}
                  style={{
                    width: 32,
                    height: 34,
                    borderRightWidth: 1,
                    borderRightColor: borderColor,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>−</Text>
                </Pressable>
                <Pressable
                  style={{ flex: 1, height: 34, alignItems: 'center', justifyContent: 'center' }}
                  onPress={handlers.onOpenPriceStepper}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={t('Price')}
                >
                  <PriceDragControl
                    style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                    label={t('Price')}
                    value={sheet.chartTradePrice}
                    step={priceStep}
                    decimals={symbolHeader.displayDecimals}
                    enabled={!sheet.chartPendingOrderSubmitting}
                    onChange={handlers.onDragPrice}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={{
                        color: textColor,
                        fontSize: 14,
                        fontWeight: '700',
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {sheet.chartTradePrice > 0
                        ? formatBackendPrice(sheet.chartTradePrice)
                        : (sheet.chartBid > 0 ? formatBackendPrice(sheet.chartBid) : '--')}
                    </Text>
                  </PriceDragControl>
                </Pressable>
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepTriggerPrice(1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Increase ${t('Trigger Price')}`}
                  style={{
                    width: 32,
                    height: 34,
                    borderLeftWidth: 1,
                    borderLeftColor: borderColor,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>+</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {sheet.isStopLimitChartOrder ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                minHeight: 46,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 10,
                borderWidth: 1,
                borderColor,
                backgroundColor: panelColor,
                gap: 10,
              }}
            >
              <Text style={{ color: textColor, fontSize: 13, fontWeight: '600', letterSpacing: 0.1 }}>
                {t('Stop Limit Price')}
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  width: 174,
                  height: 34,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor,
                  backgroundColor: softColor,
                  overflow: 'hidden',
                }}
              >
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepStopLimitPrice(-1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Decrease ${t('Stop Limit Price')}`}
                  style={{
                    width: 32,
                    height: 34,
                    borderRightWidth: 1,
                    borderRightColor: borderColor,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>−</Text>
                </Pressable>
                <Pressable
                  style={{ flex: 1, height: 34, alignItems: 'center', justifyContent: 'center' }}
                  onPress={handlers.onOpenStopLimitPriceStepper}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={t('Stop Limit Price')}
                >
                  <PriceDragControl
                    style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                    label={t('Stop Limit Price')}
                    value={sheet.chartTradeStopLimitPrice}
                    step={priceStep}
                    decimals={symbolHeader.displayDecimals}
                    enabled={!sheet.chartPendingOrderSubmitting}
                    onChange={handlers.onDragStopLimitPrice}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={{
                        color: textColor,
                        fontSize: 14,
                        fontWeight: '700',
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {sheet.chartTradeStopLimitPrice > 0 ? formatBackendPrice(sheet.chartTradeStopLimitPrice) : '--'}
                    </Text>
                  </PriceDragControl>
                </Pressable>
                <Pressable
                  disabled={!!sheet.chartPendingOrderSubmitting}
                  onPress={() => stepStopLimitPrice(1)}
                  unstable_pressDelay={0}
                  accessibilityRole="button"
                  accessibilityLabel={`Increase ${t('Stop Limit Price')}`}
                  style={{
                    width: 32,
                    height: 34,
                    borderLeftWidth: 1,
                    borderLeftColor: borderColor,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>+</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          <ChartTradeStopLevelsSection
            styles={styles}
            colors={colors}
            symbolHeader={symbolHeader}
            sheet={sheet}
            handlers={handlers}
            useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
          />

          {sheet.showChartTradeExpiration ? (isPendingChartOrderType(sheet.chartTradeOrderType)
            ? <PendingExpirationPicker value={sheet.chartPendingTimeInForce ?? 'GTC'} expiry={sheet.chartPendingExpiry ?? null} onChange={handlers.onChangePendingExpiration} />
            : <Pressable style={[styles.chartTradeInfoRow, { minHeight: 42, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor, backgroundColor: panelColor }]} onPress={handlers.onOpenExpirationMenu}>
              <Text style={{ color: textColor, fontSize: 13, fontWeight: '600' }}>{t('Expiration')}</Text>
              <Text style={{ color: colors.blue, fontSize: 12, fontWeight: '600' }}>{t(sheet.chartTradeExpiration)}</Text>
            </Pressable>) : null}

          {sheet.showChartTradeComment ? (
            <View style={{ minHeight: 42, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor, backgroundColor: panelColor, justifyContent: 'center' }}>
              {sheet.chartTradeCommentFocused && !sheet.showFloatingChartTradeCommentEditor ? (
                <View style={styles.chartTradeCommentEditorInlineRow}>
                  <View style={styles.chartTradeCommentEditorInlineInputWrap}>
                    <TextInput
                      ref={sheet.chartTradeCommentInputRef}
                      autoFocus
                      showSoftInputOnFocus
                      style={styles.chartTradeCommentEditorInlineInput}
                      value={sheet.chartTradeComment}
                      onChangeText={handlers.onChangeComment}
                      onBlur={handlers.onBlurComment}
                      placeholder={t('Comment')}
                      placeholderTextColor='#94A3B8'
                      maxLength={31}
                      multiline={false}
                      returnKeyType='done'
                      onSubmitEditing={handlers.onSubmitComment}
                    />
                  </View>
                  <Pressable
                    onPressIn={handlers.onPrepareCommentSubmit}
                    style={[
                      styles.chartTradeCommentEditorInlineSubmit,
                      !sheet.chartTradeComment.trim() && styles.chartTradeCommentEditorSubmitDisabled,
                    ]}
                    disabled={!sheet.chartTradeComment.trim()}
                    onPress={handlers.onSubmitComment}
                  >
                    <Ionicons
                      name='checkmark'
                      size={16}
                      color={sheet.chartTradeComment.trim() ? colors.blue : '#94A3B8'}
                    />
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  style={{
                    minHeight: 42,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                  onPress={handlers.onFocusComment}
                  unstable_pressDelay={0}
                >
                  <Text style={{ color: textMuted, fontSize: 12, fontWeight: '600' }}>
                    {t('Comment')}
                  </Text>
                  <Text
                    style={{
                      color: sheet.chartTradeComment.trim() ? textColor : colors.blue,
                      fontSize: 12,
                      fontWeight: '600',
                    }}
                    numberOfLines={1}
                  >
                    {sheet.chartTradeComment.trim() || t('Add comment')}
                  </Text>
                </Pressable>
              )}
            </View>
          ) : null}
        </View>

        {sheet.chartTradeOrderType === 'Market Execution' ? (
          shouldShowMarketExecutionButtons ? (
            <LiveTradeButtons
              key={`chart-trade-sheet-market-${sheet.chartSymbol}`}
              symbol={sheet.chartSymbol}
              displayDecimals={symbolHeader.displayDecimals}
              lotSize={sheet.tradeVolume}
              volumeBounds={sheet.tradeVolumeBounds}
              chartWindowPaneId={sheet.chartWindowPaneId}
              comment={sheet.chartTradeComment}
              stopLossPrice={
                !stopsTargetExistingPosition &&
                !sheet.newMarketOrderProtectionBackendLocked &&
                sheet.chartTradeSlEnabled
                  ? sheet.chartTradeSlPrice
                  : undefined
              }
              takeProfitPrice={
                !stopsTargetExistingPosition &&
                !sheet.newMarketOrderProtectionBackendLocked &&
                sheet.chartTradeTpEnabled
                  ? sheet.chartTradeTpPrice
                  : undefined
              }
              pointSize={sheet.chartProtectionTickSize ?? 0}
              protectionDraftId={sheet.directMarketProtectionDraftId}
              variant='mt5-market'
              onTradeResult={sheet.onTradeResult}
              onTradeQueueEvent={sheet.onTradeQueueEvent}
              fallbackBid={sheet.chartBid}
              fallbackAsk={sheet.chartAsk}
              isDark={isDark}
              buyColor={colors.blue}
              sellColor={colors.sellPrimary}
            />
          ) : null
        ) : (
          <>
            {isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) ? (
              <Text style={styles.chartTradeMetaText}>{t(PENDING_ORDER_PREVIEW_MESSAGE)}</Text>
            ) : null}
            <Pressable
              style={[
                styles.chartTradePlaceButton,
                disablePendingTradePlaceButton
                  ? styles.chartTradePlaceButtonDisabled
                  : { backgroundColor: sheet.chartTradeCtaColor },
              ]}
              onPress={disablePendingTradePlaceButton ? undefined : handlers.onSubmitPendingTrade}
              disabled={disablePendingTradePlaceButton}
              accessibilityRole="button"
              accessibilityState={{ disabled: disablePendingTradePlaceButton }}
            >
              <Text
                style={[
                  styles.chartTradePlaceButtonText,
                  disablePendingTradePlaceButton && styles.chartTradePlaceButtonTextDisabled,
                ]}
                numberOfLines={1}
              >
                {`${t('Place')} ${t(sheet.chartTradeOrderType)}`}
              </Text>
            </Pressable>
          </>
        )}

        <View
          style={{
            borderRadius: 10,
            borderWidth: 1,
            borderColor,
            backgroundColor: panelColor,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderBottomWidth: 1,
              borderBottomColor: borderColor,
              backgroundColor: softColor,
            }}
          >
            <Text style={{ color: textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 }}>
              LIVE TICK EXECUTION
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#2563EB' }} />
                <Text style={{ color: textMuted, fontSize: 10, fontWeight: '700' }}>{t('Bid')}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#EF4444' }} />
                <Text style={{ color: textMuted, fontSize: 10, fontWeight: '700' }}>{t('Ask')}</Text>
              </View>
            </View>
          </View>
          <LiveOrderTickExecutionGraph
            symbol={sheet.chartSymbol}
            bid={sheet.chartBid}
            ask={sheet.chartAsk}
            timestamp={sheet.chartTradeTickTimestamp}
            enabled={sheet.showChartTradeSheet}
            priceDecimals={symbolHeader.displayDecimals}
            bidColor="#2563EB"
            askColor="#EF4444"
            height={176}
            isDark={isDark}
            backgroundColor={panelColor}
          />
        </View>
      </View>
    </>
  );
}

/**
 * Pinned header rendered OUTSIDE the ScrollView so it never scrolls away.
 * Contains: symbol selector + SL/TP shortcuts + order type tabs.
 */
function ChartTradeSheetPinnedHeader({
  styles,
  colors,
  symbolHeader,
  sheet,
  handlers,
  tabs,
  components,
  compactForAppMenu = false,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  handlers: any;
  tabs: {
    scrollRef?: React.RefObject<ScrollView | null>;
  };
  components: TradeFeatureComponents;
  compactForAppMenu?: boolean;
}) {
  const { t } = useTranslation();
  const useMtPendingTradeSheetLayout = sheet.useMtPendingTradeSheetLayout;

  return (
    <>
      {/* Symbol header row */}
      <View
        style={[
          styles.chartTradeSheetHeader,
          useMtPendingTradeSheetLayout && styles.chartTradeSheetHeaderPending,
          compactForAppMenu && styles.chartTradeSheetHeaderCompact,
        ]}
      >
        {/* The pinned header uses the same touch-start path as the inline
            header, keeping symbol-picker response equal in both layouts. */}
        {/* Keep the flexible spacing outside the symbol's touch target. */}
        <View
          style={[
            styles.chartTradeSheetSymbolBlock,
            compactForAppMenu && styles.chartTradeSheetSymbolBlockCompact,
          ]}
        >
          <Pressable
            style={styles.chartTradeSheetSymbolButton}
            hitSlop={0}
            pressRetentionOffset={0}
            onPress={handlers.onOpenSymbolPicker}
            activateOnPressIn
            activateOnTouchStart
            latencyLabel="chart.symbolPicker.open"
            unstable_pressDelay={0}
          >
            <View style={styles.chartTradeSheetSymbolRow}>
              <Text style={styles.chartTradeSheetSymbolText} numberOfLines={1} adjustsFontSizeToFit>
                {symbolHeader.displaySymbol}
              </Text>
              <Ionicons name="chevron-down" size={12} color={colors.textMuted} />
            </View>
            {!compactForAppMenu ? (
              <Text style={styles.chartTradeSheetSymbolMeta} numberOfLines={1} adjustsFontSizeToFit>
                {symbolHeader.symbolName}
              </Text>
            ) : null}
          </Pressable>
        </View>
        <ChartTradeSheetHeaderActions
          styles={styles}
          colors={colors}
          sheet={sheet}
          handlers={handlers}
        />
      </View>

      {/* Order type tabs row */}
      <ScrollView
        ref={tabs.scrollRef}
        horizontal
        nestedScrollEnabled
        directionalLockEnabled
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={[
          styles.chartTradeTypeTabsScroll,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsScrollPending,
        ]}
        contentContainerStyle={[
          styles.chartTradeTypeTabs,
          useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsPending,
        ]}
      >
        {CHART_ORDER_TYPES.map((option) => {
          const active = option === sheet.chartTradeOrderType;
          const isMarketExecution = option === 'Market Execution';
          const isBackendLocked = isPendingOrderTypeBackendLocked(option);
          return (
            <Pressable
              key={option}
              hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
              style={[
                styles.chartTradeTypeTab,
                useMtPendingTradeSheetLayout && styles.chartTradeTypeTabPending,
                useMtPendingTradeSheetLayout && isMarketExecution && styles.chartTradeTypeTabPendingMarketExecution,
                active && styles.chartTradeTypeTabActive,
                useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabPendingActive,
                isBackendLocked && styles.chartTradeTypeTabLocked,
              ]}
              disabled={isBackendLocked}
              accessibilityRole="button"
              accessibilityLabel={isBackendLocked ? `${t(option)}. ${t('Locked')}` : t(option)}
              accessibilityState={{ selected: active, disabled: isBackendLocked }}
              onPress={() => handlers.onSelectOrderType(option)}
              unstable_pressDelay={0}
            >
              <Text
                style={[
                  styles.chartTradeTypeTabText,
                  useMtPendingTradeSheetLayout && styles.chartTradeTypeTabTextPending,
                  useMtPendingTradeSheetLayout
                  && isMarketExecution
                  && styles.chartTradeTypeTabTextPendingMarketExecution,
                  active && styles.chartTradeTypeTabTextActive,
                  useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabTextPendingActive,
                  active && !isMarketExecution && {
                    color: getChartOrderSide(option) === 'sell' ? colors.sellPrimary : colors.blue,
                  },
                  isBackendLocked && styles.chartTradeTypeTabTextLocked,
                ]}
                numberOfLines={1}
              >
                {t(option)}
              </Text>
              {isBackendLocked ? (
                <Ionicons name="lock-closed" size={13} color={colors.textMuted} />
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </>
  );
}

/**
 * Body content rendered INSIDE the ScrollView — everything below symbol header and tabs.
 */
function ChartTradeSheetBody({
  components,
  styles,
  isDark,
  colors,
  symbolHeader,
  sheet,
  handlers,
}: {
  components: TradeFeatureComponents;
  styles: any;
  isDark: boolean;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  handlers: any;
}) {
  const T = useTheme() as Record<string, any>;
  const { t } = useTranslation();
  const {
    LiveTradeButtons,
    ChartTradeVolumeSlider,
  } = components;
  const panelColor = T.glass2 ?? '#1E1E1E';
  const softColor = T.glass1 ?? '#141414';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? colors.textMuted ?? 'rgba(235,235,245,0.48)';

  const useMtPendingTradeSheetLayout = sheet.useMtPendingTradeSheetLayout;
  const shouldShowMarketExecutionButtons = shouldShowChartTradeSheetMarketExecutionButtons({
    chartTradeOrderType: sheet.chartTradeOrderType,
    showInlineFooterWhileSheetOpen: !!sheet.showInlineFooterWhileSheetOpen,
  });
  const stopsTargetExistingPosition = !!sheet.chartStopsTargetExistingPosition;
  const disablePendingTradePlaceButton =
    isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) || sheet.disablePendingTradePlaceButton;
  const priceStep = sheet.chartProtectionTickSize ?? (sheet.chartPointSize > 0 ? sheet.chartPointSize * 10 : 0.01);
  const decimals = Number.isFinite(symbolHeader.displayDecimals) ? symbolHeader.displayDecimals : 2;
  const stepTriggerPrice = (dir: -1 | 1) => {
    const base = sheet.chartTradePrice > 0 ? sheet.chartTradePrice : (sheet.chartBid > 0 ? sheet.chartBid : priceStep * 100);
    const next = Number((Math.max(priceStep, base + dir * priceStep)).toFixed(decimals));
    handlers.onDragPrice?.(next);
  };
  const stepStopLimitPrice = (dir: -1 | 1) => {
    const base = sheet.chartTradeStopLimitPrice > 0 ? sheet.chartTradeStopLimitPrice : (sheet.chartTradePrice > 0 ? sheet.chartTradePrice : priceStep * 100);
    const next = Number((Math.max(priceStep, base + dir * priceStep)).toFixed(decimals));
    handlers.onDragStopLimitPrice?.(next);
  };

  return (
    <View style={[styles.chartTradeSheetBody, useMtPendingTradeSheetLayout && styles.chartTradeSheetBodyPending]}>
      <ChartTradeVolumeSection
        ChartTradeVolumeSlider={ChartTradeVolumeSlider}
        styles={styles}
        colors={colors}
        sheet={sheet}
        handlers={handlers}
        useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
      />

      {/* Spaced Order Parameter Cards */}
      <View style={{ gap: 8, marginTop: 6, marginBottom: 8 }}>
        {/* Live Bid / Ask Card */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: 40,
            borderRadius: 10,
            borderWidth: 1,
            borderColor,
            backgroundColor: panelColor,
            paddingHorizontal: 12,
            paddingVertical: 6,
          }}
        >
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 12 }}>
            <Text style={{ color: textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.2 }}>{t('Bid')}</Text>
            <Text numberOfLines={1} style={{ color: textColor, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {(sheet.chartBid || symbolHeader.chartBid) > 0 ? formatBackendPrice(sheet.chartBid || symbolHeader.chartBid) : '--'}
            </Text>
          </View>
          <View style={{ width: 1, height: 16, backgroundColor: borderColor }} />
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12 }}>
            <Text style={{ color: textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.2 }}>{t('Ask')}</Text>
            <Text numberOfLines={1} style={{ color: textColor, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {(sheet.chartAsk || symbolHeader.chartAsk) > 0 ? formatBackendPrice(sheet.chartAsk || symbolHeader.chartAsk) : '--'}
            </Text>
          </View>
        </View>

        {isPendingChartOrderType(sheet.chartTradeOrderType) ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 46,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 10,
              borderWidth: 1,
              borderColor,
              backgroundColor: panelColor,
              gap: 10,
            }}
          >
            <Text style={{ color: textColor, fontSize: 13, fontWeight: '600', letterSpacing: 0.1 }}>
              {t('Trigger Price')}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                width: 174,
                height: 34,
                borderRadius: 7,
                borderWidth: 1,
                borderColor,
                backgroundColor: softColor,
                overflow: 'hidden',
              }}
            >
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepTriggerPrice(-1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Decrease ${t('Trigger Price')}`}
                style={{
                  width: 32,
                  height: 34,
                  borderRightWidth: 1,
                  borderRightColor: borderColor,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>−</Text>
              </Pressable>
              <Pressable
                style={{ flex: 1, height: 34, alignItems: 'center', justifyContent: 'center' }}
                onPress={handlers.onOpenPriceStepper}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={t('Price')}
              >
                <PriceDragControl
                  style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                  label={t('Price')}
                  value={sheet.chartTradePrice}
                  step={priceStep}
                  decimals={decimals}
                  enabled={!sheet.chartPendingOrderSubmitting}
                  onChange={handlers.onDragPrice}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={{
                      color: textColor,
                      fontSize: 14,
                      fontWeight: '700',
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {sheet.chartTradePrice > 0
                      ? formatBackendPrice(sheet.chartTradePrice)
                      : (sheet.chartBid > 0 ? formatBackendPrice(sheet.chartBid) : '--')}
                  </Text>
                </PriceDragControl>
              </Pressable>
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepTriggerPrice(1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Increase ${t('Trigger Price')}`}
                style={{
                  width: 32,
                  height: 34,
                  borderLeftWidth: 1,
                  borderLeftColor: borderColor,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>+</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {sheet.isStopLimitChartOrder ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 46,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 10,
              borderWidth: 1,
              borderColor,
              backgroundColor: panelColor,
              gap: 10,
            }}
          >
            <Text style={{ color: textColor, fontSize: 13, fontWeight: '600', letterSpacing: 0.1 }}>
              {t('Stop Limit Price')}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                width: 174,
                height: 34,
                borderRadius: 7,
                borderWidth: 1,
                borderColor,
                backgroundColor: softColor,
                overflow: 'hidden',
              }}
            >
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepStopLimitPrice(-1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Decrease ${t('Stop Limit Price')}`}
                style={{
                  width: 32,
                  height: 34,
                  borderRightWidth: 1,
                  borderRightColor: borderColor,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>−</Text>
              </Pressable>
              <Pressable
                style={{ flex: 1, height: 34, alignItems: 'center', justifyContent: 'center' }}
                onPress={handlers.onOpenStopLimitPriceStepper}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={t('Stop Limit Price')}
              >
                <PriceDragControl
                  style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                  label={t('Stop Limit Price')}
                  value={sheet.chartTradeStopLimitPrice}
                  step={priceStep}
                  decimals={decimals}
                  enabled={!sheet.chartPendingOrderSubmitting}
                  onChange={handlers.onDragStopLimitPrice}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={{
                      color: textColor,
                      fontSize: 14,
                      fontWeight: '700',
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {sheet.chartTradeStopLimitPrice > 0 ? formatBackendPrice(sheet.chartTradeStopLimitPrice) : '--'}
                  </Text>
                </PriceDragControl>
              </Pressable>
              <Pressable
                disabled={!!sheet.chartPendingOrderSubmitting}
                onPress={() => stepStopLimitPrice(1)}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={`Increase ${t('Stop Limit Price')}`}
                style={{
                  width: 32,
                  height: 34,
                  borderLeftWidth: 1,
                  borderLeftColor: borderColor,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: textSub, fontSize: 16, fontWeight: '600', lineHeight: 18 }}>+</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <ChartTradeStopLevelsSection
          styles={styles}
          colors={colors}
          symbolHeader={symbolHeader}
          sheet={sheet}
          handlers={handlers}
          useMtPendingTradeSheetLayout={useMtPendingTradeSheetLayout}
        />

        {sheet.showChartTradeExpiration ? (isPendingChartOrderType(sheet.chartTradeOrderType) ? (
          <PendingExpirationPicker
            value={sheet.chartPendingTimeInForce ?? 'GTC'}
            expiry={sheet.chartPendingExpiry ?? null}
            onChange={handlers.onChangePendingExpiration}
          />
        ) : (
          <Pressable
            style={[styles.chartTradeInfoRow, { minHeight: 42, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor, backgroundColor: panelColor }]}
            onPress={handlers.onOpenExpirationMenu}
          >
            <Text style={{ color: textColor, fontSize: 13, fontWeight: '600' }}>{t('Expiration')}</Text>
            <Text style={{ color: textSub, fontSize: 12, fontWeight: '600' }}>{t(sheet.chartTradeExpiration)}</Text>
          </Pressable>
        )) : null}

        {sheet.showChartTradeComment ? (
          <View style={{ minHeight: 42, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor, backgroundColor: panelColor, justifyContent: 'center' }}>
            {sheet.chartTradeCommentFocused && !sheet.showFloatingChartTradeCommentEditor ? (
              <View style={styles.chartTradeCommentEditorInlineRow}>
                <View style={styles.chartTradeCommentEditorInlineInputWrap}>
                  <TextInput
                    ref={sheet.chartTradeCommentInputRef}
                    autoFocus
                    showSoftInputOnFocus
                    style={styles.chartTradeCommentEditorInlineInput}
                    value={sheet.chartTradeComment}
                    onChangeText={handlers.onChangeComment}
                    onBlur={handlers.onBlurComment}
                    placeholder={t('Comment')}
                    placeholderTextColor='#94A3B8'
                    maxLength={31}
                    multiline={false}
                    returnKeyType='done'
                    onSubmitEditing={handlers.onSubmitComment}
                  />
                </View>
                <Pressable
                  onPressIn={handlers.onPrepareCommentSubmit}
                  style={[
                    styles.chartTradeCommentEditorInlineSubmit,
                    !sheet.chartTradeComment.trim() && styles.chartTradeCommentEditorSubmitDisabled,
                  ]}
                  disabled={!sheet.chartTradeComment.trim()}
                  onPress={handlers.onSubmitComment}
                >
                  <Ionicons
                    name='checkmark'
                    size={16}
                    color={sheet.chartTradeComment.trim() ? colors.blue : '#94A3B8'}
                  />
                </Pressable>
              </View>
            ) : (
              <Pressable
                style={{
                  minHeight: 42,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
                onPress={handlers.onFocusComment}
                unstable_pressDelay={0}
              >
                <Text style={{ color: textMuted, fontSize: 12, fontWeight: '600' }}>
                  {t('Comment')}
                </Text>
                <Text
                  style={{
                    color: sheet.chartTradeComment.trim() ? textColor : colors.blue,
                    fontSize: 12,
                    fontWeight: '600',
                  }}
                  numberOfLines={1}
                >
                  {sheet.chartTradeComment.trim() || t('Add comment')}
                </Text>
              </Pressable>
            )}
          </View>
        ) : null}
      </View>

      {sheet.chartTradeOrderType === 'Market Execution' ? (
        shouldShowMarketExecutionButtons ? (
          <LiveTradeButtons
            key={`chart-trade-sheet-market-${sheet.chartSymbol}`}
            symbol={sheet.chartSymbol}
            displayDecimals={symbolHeader.displayDecimals}
            lotSize={sheet.tradeVolume}
            volumeBounds={sheet.tradeVolumeBounds}
            chartWindowPaneId={sheet.chartWindowPaneId}
            comment={sheet.chartTradeComment}
            stopLossPrice={
              !stopsTargetExistingPosition &&
              !sheet.newMarketOrderProtectionBackendLocked &&
              sheet.chartTradeSlEnabled
                ? sheet.chartTradeSlPrice
                : undefined
            }
            takeProfitPrice={
              !stopsTargetExistingPosition &&
              !sheet.newMarketOrderProtectionBackendLocked &&
              sheet.chartTradeTpEnabled
                ? sheet.chartTradeTpPrice
                : undefined
            }
            pointSize={sheet.chartProtectionTickSize ?? 0}
            protectionDraftId={sheet.directMarketProtectionDraftId}
            variant='mt5-market'
            onTradeResult={sheet.onTradeResult}
            onTradeQueueEvent={sheet.onTradeQueueEvent}
            fallbackBid={sheet.chartBid}
            fallbackAsk={sheet.chartAsk}
            isDark={isDark}
            buyColor={colors.blue}
            sellColor={colors.sellPrimary}
          />
        ) : null
      ) : (
        <>
          {isPendingOrderPlacementBackendLocked(sheet.chartTradeOrderType) ? (
            <Text style={styles.chartTradeMetaText}>{t(PENDING_ORDER_PREVIEW_MESSAGE)}</Text>
          ) : null}
          <Pressable
            style={[
              styles.chartTradePlaceButton,
              disablePendingTradePlaceButton
                ? styles.chartTradePlaceButtonDisabled
                : { backgroundColor: sheet.chartTradeCtaColor },
            ]}
            onPress={disablePendingTradePlaceButton ? undefined : handlers.onSubmitPendingTrade}
            disabled={disablePendingTradePlaceButton}
            accessibilityRole="button"
            accessibilityState={{ disabled: disablePendingTradePlaceButton }}
          >
            <Text
              style={[
                styles.chartTradePlaceButtonText,
                disablePendingTradePlaceButton && styles.chartTradePlaceButtonTextDisabled,
              ]}
              numberOfLines={1}
            >
              {`${t('Place')} ${t(sheet.chartTradeOrderType)}`}
            </Text>
          </Pressable>
        </>
      )}

      <View
        style={{
          marginTop: 8,
          borderRadius: 10,
          borderWidth: 1,
          borderColor,
          backgroundColor: panelColor,
          overflow: 'hidden',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, paddingTop: 7, paddingBottom: 2 }}>
          <Text style={{ color: textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase' }}>
            {t('Live Tick Execution')}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.blue }} />
              <Text style={{ color: textSub, fontSize: 10, fontWeight: '600' }}>{t('Bid')}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.sellPrimary }} />
              <Text style={{ color: textSub, fontSize: 10, fontWeight: '600' }}>{t('Ask')}</Text>
            </View>
          </View>
        </View>
        <LiveOrderTickExecutionGraph
          symbol={sheet.chartSymbol}
          bid={sheet.chartBid}
          ask={sheet.chartAsk}
          timestamp={sheet.chartTradeTickTimestamp}
          enabled={sheet.showChartTradeSheet}
          priceDecimals={symbolHeader.displayDecimals}
          bidColor="#2563EB"
          askColor="#EF4444"
          height={176}
          isDark={isDark}
        />
      </View>
    </View>
  );
}

function ChartTradeSheetDragHeader({
  styles,
  sheet,
  handlers,
  compactForAppMenu = false,
}: {
  styles: any;
  colors: { blue: string; textMuted: string; sellPrimary: string };
  sheet: any;
  handlers: any;
  compactForAppMenu?: boolean;
}) {
  if (!shouldShowChartTradeSheetHandle({ chartTradeSheetMode: sheet.chartTradeSheetMode })) {
    return null;
  }

  return (
    <View
      style={[
        styles.chartTradeSheetDragRegion,
        sheet.useMtPendingTradeSheetLayout && styles.chartTradeSheetDragRegionPending,
        compactForAppMenu && styles.chartTradeSheetDragRegionCompact,
      ]}
    >
      <Pressable
        style={[
          styles.chartTradeSheetHandleWrap,
          compactForAppMenu && styles.chartTradeSheetHandleWrapCompact,
        ]}
        onPress={handlers.onToggleSheetMode}
        unstable_pressDelay={0}
      >
        <View
          style={[
            styles.chartTradeSheetHandle,
            compactForAppMenu && styles.chartTradeSheetHandleCompact,
          ]}
        />
      </Pressable>
    </View>
  );
}

type ChartTradeOverlayLayerProps = {
  components: TradeFeatureComponents;
  styles: any;
  isDark: boolean;
  colors: {
    blue: string;
    textMuted: string;
    sellPrimary: string;
  };
  symbolHeader: {
    displaySymbol: string;
    symbolName: string;
    chartBid: number;
    chartAsk: number;
    changePct?: number | null;
    displayDecimals: number;
  };
  sheet: any;
  footer: any;
  handlers: any;
};

export function ChartTradeOverlayLayer({
  components,
  styles,
  isDark,
  colors,
  symbolHeader,
  sheet,
  footer,
  handlers,
}: ChartTradeOverlayLayerProps) {
  const {
    LiveTradeButtons,
    ChartFooterLotPicker,
  } = components;
  const showInlineFooterDock = !!sheet.showInlineFooterDockWhileSheetOpen;
  const showSheetBody = shouldRenderChartTradeSheetBody({
    chartTradeSheetMode: sheet.chartTradeSheetMode,
  });
  const compactForAppMenu =
    !!sheet.chartTradeSheetPortalEnabled && sheet.chartTradeSheetMode === 'collapsed';
  // Full max height + translateY for every mode (hidden/collapsed/expanded).
  // Using only the collapsed height without transform clipped the pinned header
  // and order-type tabs so SL/TP looked empty after open.
  const chartTradeSheetFrameHeight = Math.max(
    Number(sheet.chartTradeSheetMaxHeight) || 0,
    Number(sheet.chartTradeSheetCollapsedHeight) || 0,
    resolveChartTradeSheetFrameHeight({
      chartTradeSheetMode: sheet.chartTradeSheetMode,
      collapsedHeight: sheet.chartTradeSheetCollapsedHeight,
      maxHeight: sheet.chartTradeSheetMaxHeight,
    }),
  );
  const showTradeFooterDock = showInlineFooterDock || footer.showFloatingFooterTradeRow;
  const tradeFooterDockVisible = showInlineFooterDock || footer.floatingFooterTradeRowVisible;
  const isAndroidFloatingFooterLotEditor =
    Platform.OS === 'android' &&
    footer.footerLotEditorFocused &&
    footer.showFloatingFooterTradeRow;
  const fallbackTradeFooterDockBottom = isAndroidFloatingFooterLotEditor
    ? FOOTER_TRADE_DOCK_ANDROID_BOTTOM_SAFE_GAP
    : footer.footerTradeRowKeyboardOffset;
  const resolvedTradeFooterDockBottom = resolveFooterTradeDockBottom({
    platform: Platform.OS,
    footerLotEditorFocused: !!footer.footerLotEditorFocused,
    showFloatingFooterTradeRow: !!footer.showFloatingFooterTradeRow,
    showInlineFooterDock,
    footerTradeRowKeyboardOffset: footer.footerTradeRowKeyboardOffset,
    keyboardVisibleHeight: footer.keyboardVisibleHeight,
    keyboardResizesHost: footer.keyboardResizesHost,
    footerKeyboardAvoidanceOffset: footer.footerKeyboardAvoidanceOffset,
    androidFocusedLotEditorBottomGap: FOOTER_TRADE_DOCK_ANDROID_BOTTOM_SAFE_GAP,
  });
  const tradeFooterDockBottom = Number.isFinite(resolvedTradeFooterDockBottom)
    ? resolvedTradeFooterDockBottom
    : fallbackTradeFooterDockBottom;
  const tradeSheetBottomInset =
    Number.isFinite(sheet.chartTradeSheetBottomInset) && sheet.chartTradeSheetBottomInset > 0
      ? sheet.chartTradeSheetBottomInset
      : 0;
  // Optional bottom reservation for callers that deliberately keep a footer
  // visible.
  const tradeSheetFrameBottom = tradeSheetBottomInset;
  // Pre-mounted while Chart is focused for legacy/internal sheet routes.
  const mountTradeSheet = !!(sheet.mountChartTradeSheet || sheet.showChartTradeSheet);

  return (
    <>
      <ChartTradeSheetPortal
        enabled={!!sheet.chartTradeSheetPortalEnabled}
        keepMounted={!!sheet.chartTradeSheetPortalKeepMounted}
        visible={!!sheet.chartTradeSheetPortalVisible}
        top={sheet.chartTradeSheetPortalTop}
        bottom={sheet.chartTradeSheetPortalBottom}
      >
        {mountTradeSheet ? (
        <View
          pointerEvents={sheet.showChartTradeSheet ? 'box-none' : 'none'}
          accessibilityElementsHidden={!sheet.showChartTradeSheet}
          importantForAccessibility={sheet.showChartTradeSheet ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.chartTradeSheetLayer,
            { opacity: sheet.showChartTradeSheet ? 1 : 0 },
            sheet.chartTradeSheetFrozenLayerHeight > 0 && { height: sheet.chartTradeSheetFrozenLayerHeight },
          ]}
        >
          <Animated.View
            style={[
              styles.chartTradeSheetFrame,
              styles.chartTradeSheetOverlayFrame,
              { height: chartTradeSheetFrameHeight },
              tradeSheetFrameBottom > 0 && { bottom: tradeSheetFrameBottom },
              // Always drive translateY — skipping it in collapsed mode left the
              // sheet at the wrong offset and clipped handle/header/tabs.
              sheet.chartTradeSheetAnimatedStyle,
            ]}
          >
            <View
              collapsable={false}
              style={[
                styles.chartTradeSheet,
                styles.chartTradeSheetInline,
                styles.chartTradeSheetInlineFloating,
                sheet.useMtPendingTradeSheetLayout && styles.chartTradeSheetPending,
              ]}
            >
              <View
                collapsable={false}
                style={!showSheetBody ? styles.chartTradeSheetCollapsedDragSurface : undefined}
              >
                {/* Keep the pan recognizer on the handle only. The pinned
                    symbol control opens on touch-start, so sharing the whole
                    header with the pan recognizer could open the picker when
                    the user intended to drag the trade sheet. */}
                <GestureDetector gesture={sheet.chartTradeSheetDragGesture}>
                  <View collapsable={false}>
                    <ChartTradeSheetDragHeader
                      styles={styles}
                      colors={colors}
                      sheet={sheet}
                      handlers={handlers}
                      compactForAppMenu={compactForAppMenu}
                    />
                  </View>
                </GestureDetector>

                {/* Pinned symbol header - always visible, never scrolls away */}
                <ChartTradeSheetPinnedHeader
                  styles={styles}
                  colors={colors}
                  symbolHeader={symbolHeader}
                  sheet={sheet}
                  handlers={handlers}
                  compactForAppMenu={compactForAppMenu}
                  tabs={{
                    scrollRef: sheet.chartTradeTypeTabsOverlayScrollRef,
                  }}
                  components={components}
                />
              </View>

              {showSheetBody ? (
                <ScrollView
                  canCancelContentTouches={Platform.OS === 'ios'}
                  ref={sheet.chartTradeSheetScrollRef}
                  style={styles.chartTradeSheetContentScroll}
                  contentContainerStyle={[
                    styles.chartTradeSheetContent,
                    { paddingBottom: sheet.chartTradeSheetContentBottomPadding },
                  ]}
                  nestedScrollEnabled
                  // Smooth native scrolling: allow light bounce on iOS, keep
                  // Android overscroll off, and avoid thrashing on every frame.
                  bounces={Platform.OS === 'ios'}
                  alwaysBounceVertical={false}
                  overScrollMode="never"
                  decelerationRate="normal"
                  removeClippedSubviews={Platform.OS === 'android'}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="always"
                  keyboardDismissMode={sheet.chartTradeCommentFocused ? 'none' : Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                  // 16ms is enough for offset bookkeeping; lower values force
                  // JS scroll events every frame and make the sheet feel sticky.
                  scrollEventThrottle={32}
                  onScroll={(event) => {
                    handlers.onTradeSheetScroll(event.nativeEvent.contentOffset.y);
                  }}
                >
                  <ChartTradeSheetBody
                    components={components}
                    styles={styles}
                    isDark={isDark}
                    colors={colors}
                    symbolHeader={symbolHeader}
                    sheet={sheet}
                    handlers={handlers}
                  />
                </ScrollView>
              ) : null}
            </View>
          </Animated.View>
        </View>
        ) : null}
      </ChartTradeSheetPortal>

      {sheet.showHiddenInlineTradeSheet ? (
        <Animated.View
          pointerEvents="none"
          style={[
            { display: 'none' },
            styles.chartTradeSheetFrame,
            { height: sheet.chartTradeSheetMaxHeight },
            tradeSheetFrameBottom > 0 && { bottom: tradeSheetFrameBottom },
            sheet.chartTradeSheetAnimatedStyle,
          ]}
        >
          <View
            style={[
              styles.chartTradeSheet,
              styles.chartTradeSheetInline,
              styles.chartTradeSheetInlineFloating,
              sheet.useMtPendingTradeSheetLayout && styles.chartTradeSheetPending,
            ]}
          >
            {shouldShowChartTradeSheetHandle({ chartTradeSheetMode: sheet.chartTradeSheetMode }) ? (
              <View collapsable={false}>
                <ChartTradeSheetDragHeader
                  styles={styles}
                  colors={colors}
                  sheet={sheet}
                  handlers={handlers}
                />
              </View>
            ) : null}

            <ScrollView
              canCancelContentTouches={Platform.OS === 'ios'}
              style={styles.chartTradeSheetContentScroll}
              contentContainerStyle={[
                styles.chartTradeSheetContent,
                { paddingBottom: sheet.chartTradeSheetContentBottomPadding },
              ]}
              nestedScrollEnabled
              bounces={false}
              keyboardShouldPersistTaps="always"
              keyboardDismissMode={sheet.chartTradeCommentFocused ? 'none' : Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              scrollEventThrottle={16}
              onScroll={(event) => {
                handlers.onTradeSheetScroll(event.nativeEvent.contentOffset.y);
              }}
            >
              <ChartTradeSheetContent
                components={components}
                styles={styles}
                isDark={isDark}
                colors={colors}
                symbolHeader={symbolHeader}
                sheet={sheet}
                handlers={handlers}
                tabs={{
                  scrollRef: sheet.chartTradeTypeTabsInlineScrollRef,
                }}
              />
            </ScrollView>
          </View>
        </Animated.View>
      ) : null}

      {showTradeFooterDock ? (
        <View
          pointerEvents={tradeFooterDockVisible ? 'box-none' : 'none'}
          style={styles.footerTradeDockLayer}
        >
          <View
            pointerEvents={tradeFooterDockVisible ? 'auto' : 'none'}
            style={[
              styles.footerTradeDock,
              {
                bottom: tradeFooterDockBottom,
                opacity: tradeFooterDockVisible ? 1 : 0,
              },
            ]}
          >
            <LiveTradeButtons
              key={`chart-trade-footer-dock-${sheet.chartSymbol}`}
              executionDisabled={sheet.chartPendingPreviewActive}
              symbol={sheet.chartSymbol}
              displayDecimals={symbolHeader.displayDecimals}
              lotSize={sheet.tradeVolume}
              volumeBounds={sheet.tradeVolumeBounds}
              chartWindowPaneId={sheet.chartWindowPaneId}
              onTradeResult={sheet.onTradeResult}
              onTradeQueueEvent={sheet.onTradeQueueEvent}
              comment={sheet.chartTradeComment}
              stopLossPrice={sheet.directMarketStopLossPrice}
              takeProfitPrice={sheet.directMarketTakeProfitPrice}
              protectionDraftId={sheet.directMarketProtectionDraftId}
              pointSize={sheet.chartProtectionTickSize ?? 0}
              onEditLot={handlers.onEditLot}
              onOpenLotEditor={handlers.onOpenLotEditor}
              isLotEditing={footer.footerLotEditorFocused}
              lotDraft={footer.lotInput}
              lotInputRef={footer.footerLotEditorInputRef}
              onLotDraftChange={handlers.onLotDraftChange}
              onLotDraftBlur={handlers.onLotDraftBlur}
              onLotDraftEndEditing={handlers.onLotDraftEndEditing}
              onLotDraftSubmit={handlers.onLotDraftSubmit}
              onDecreaseLot={handlers.onDecreaseLot}
              onIncreaseLot={handlers.onIncreaseLot}
              fallbackBid={sheet.chartBid}
              fallbackAsk={sheet.chartAsk}
              isDark={isDark}
              buyColor={colors.blue}
              sellColor={colors.sellPrimary}
            />
          </View>
        </View>
      ) : null}

      {footer.showFooterLotPicker && !sheet.showChartTradeSheet ? (
        <ChartFooterLotPicker
          visible={footer.showFooterLotPicker}
          mode={footer.footerLotPickerMode ?? 'absolute'}
          value={sheet.tradeVolume}
          bounds={sheet.tradeVolumeBounds}
          bottomOffset={
            footer.floatingFooterTradeRowVisible
              ? footer.footerTradeRowKeyboardOffset + FOOTER_LOT_PICKER_BASE_OFFSET
              : FOOTER_LOT_PICKER_BASE_OFFSET
          }
          styles={styles}
          onClose={handlers.onCloseFooterLotPicker}
          onSelect={handlers.onSelectFooterLot}
        />
      ) : null}

    </>
  );
}

type ChartTradeInlineFooterProps = {
  LiveTradeButtons: React.ComponentType<any>;
  styles: any;
  animatedStyle: any;
  containerRef?: React.RefObject<View | null>;
  isDark: boolean;
  buyColor: string;
  sellColor: string;
  hideInlineTradeRow?: boolean;
  showFloatingFooterTradeRow: boolean;
  chartSymbol: string;
  chartWindowPaneId?: string;
  displayDecimals: number;
  tradeVolume: number;
  tradeVolumeBounds: any;
  onTradeResult: (feedback: any) => void;
  onTradeQueueEvent: (event: any) => void;
  comment?: string;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  protectionDraftId?: string;
  pointSize?: number;
  onEditLot: () => void;
  onOpenLotEditor: (mode?: 'absolute' | 'increase' | 'decrease') => void;
  isLotEditing: boolean;
  lotDraft: string;
  lotInputRef: React.RefObject<TextInput | null>;
  onLotDraftChange: (text: string) => void;
  onLotDraftBlur: () => void;
  onLotDraftEndEditing: (event: any) => void;
  onLotDraftSubmit: (event?: any) => void;
  onDecreaseLot: () => void;
  onIncreaseLot: () => void;
  lotInvalid?: boolean;
  invalidLotDisplay?: string;
  active?: boolean;
  executionDisabled?: boolean;
  fallbackBid?: number | null;
  fallbackAsk?: number | null;
  compactPane?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
};

export function ChartTradeInlineFooter({
  LiveTradeButtons,
  styles,
  animatedStyle,
  containerRef,
  isDark,
  buyColor,
  sellColor,
  hideInlineTradeRow = false,
  showFloatingFooterTradeRow,
  chartSymbol,
  chartWindowPaneId,
  displayDecimals,
  tradeVolume,
  tradeVolumeBounds,
  onTradeResult,
  onTradeQueueEvent,
  comment,
  stopLossPrice,
  takeProfitPrice,
  protectionDraftId,
  pointSize,
  onEditLot,
  onOpenLotEditor,
  isLotEditing,
  lotDraft,
  lotInputRef,
  onLotDraftChange,
  onLotDraftBlur,
  onLotDraftEndEditing,
  onLotDraftSubmit,
  onDecreaseLot,
  onIncreaseLot,
  lotInvalid = false,
  invalidLotDisplay,
  active = true,
  executionDisabled = false,
  fallbackBid,
  fallbackAsk,
  compactPane = false,
  onLayout,
}: ChartTradeInlineFooterProps) {
  const inlineFooterReceivesTouches = !showFloatingFooterTradeRow && !hideInlineTradeRow;
  const shouldPreserveInlineFooterSpace = showFloatingFooterTradeRow && !hideInlineTradeRow;

  return (
    <Animated.View
      ref={containerRef}
      pointerEvents={inlineFooterReceivesTouches ? 'auto' : 'none'}
      onLayout={onLayout}
      style={[styles.bottomArea, animatedStyle]}
    >
      {inlineFooterReceivesTouches ? (
        <LiveTradeButtons
          key={`chart-trade-inline-footer-${chartSymbol}`}
          executionDisabled={executionDisabled}
          symbol={chartSymbol}
          chartWindowPaneId={chartWindowPaneId}
          displayDecimals={displayDecimals}
          lotSize={tradeVolume}
          volumeBounds={tradeVolumeBounds}
          onTradeResult={onTradeResult}
          onTradeQueueEvent={onTradeQueueEvent}
          comment={comment}
          stopLossPrice={stopLossPrice}
          takeProfitPrice={takeProfitPrice}
          protectionDraftId={protectionDraftId}
          pointSize={pointSize}
          onEditLot={onEditLot}
          onOpenLotEditor={onOpenLotEditor}
          isLotEditing={isLotEditing}
          lotDraft={lotDraft}
          lotInputRef={lotInputRef}
          onLotDraftChange={onLotDraftChange}
          onLotDraftBlur={onLotDraftBlur}
          onLotDraftEndEditing={onLotDraftEndEditing}
          onLotDraftSubmit={onLotDraftSubmit}
          onDecreaseLot={onDecreaseLot}
          onIncreaseLot={onIncreaseLot}
          lotInvalid={lotInvalid}
          invalidLotDisplay={invalidLotDisplay}
          active={active}
          fallbackBid={fallbackBid}
          fallbackAsk={fallbackAsk}
          isDark={isDark}
          buyColor={buyColor}
          sellColor={sellColor}
          compactPane={compactPane}
        />
      ) : shouldPreserveInlineFooterSpace ? (
        <View pointerEvents="none" style={INLINE_FOOTER_TRADE_ROW_RESERVE_STYLE} />
      ) : null}
    </Animated.View>
  );
}
