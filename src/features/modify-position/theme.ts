// Colors for the modify position sheet in dark mode and light mode,
// derived directly from the app's GDark and GLight design tokens so the
// screen matches Trade, Order Ticket, Close Position, and Settings seamlessly.

import { GDark, GLight } from '../../ui/theme/glass';

export interface ModifyPositionPalette {
  backdrop: string;
  sheetBg: string;
  sheetBorder: string;
  sheetTopBorder: string;
  headerBg: string;
  headerBorder: string;
  titleText: string;
  sideBadgeText: string;
  metaText: string;
  closeIcon: string;
  toolbarBg: string;
  toolbarBorder: string;
  toolBtnBg: string;
  toolBtnBorder: string;
  toolBtnIcon: string;
  toolBtnActiveBg: string;
  toolBtnActiveBorder: string;
  toolBtnActiveIcon: string;
  chartBg: string;
  chartAxisBg: string;
  chartGrid: string;
  chartBorder: string;
  chartAxisText: string;
  askColor: string;
  bidColor: string;
  domBg: string;
  domHeaderBg: string;
  domHeaderText: string;
  domBorder: string;
  domAskRowBg: string;
  domAskBestBg: string;
  domAskText: string;
  domAskBar: string;
  domAskBtnBorder: string;
  domBidRowBg: string;
  domBidBestBg: string;
  domBidText: string;
  domBidBar: string;
  domBidBtnBorder: string;
  domVolText: string;
  domSpreadBg: string;
  domSpreadText: string;
  domSpreadBorder: string;
  domBtnBg: string;
  labelText: string;
  unitText: string;
  cardBg: string;
  cardBorder: string;
  divider: string;
  recessedBg: string;
  recessedBorder: string;
  slAccent: string;
  tpAccent: string;
  inputBg: string;
  inputBorder: string;
  inputFocusBorder: string;
  inputInvalidBorder: string;
  inputText: string;
  inputPlaceholder: string;
  inputDisabledBg: string;
  inputDisabledText: string;
  chipBg: string;
  chipBorder: string;
  chipText: string;
  deltaIncBg: string;
  deltaIncBorder: string;
  deltaIncText: string;
  deltaDecBg: string;
  deltaDecBorder: string;
  deltaDecText: string;
  partialCloseBg: string;
  partialCloseBorder: string;
  partialCloseText: string;
  quoteCardBg: string;
  quoteCardBorder: string;
  quoteBidEmphasis: string;
  quoteAskEmphasis: string;
  quotePriceText: string;
  spreadPillBg: string;
  spreadPillBorder: string;
  spreadPillText: string;
  modifyBtnBg: string;
  modifyBtnBorder: string;
  modifyBtnText: string;
  sellBtnBg: string;
  sellBtnBorder: string;
  sellBtnText: string;
  buyBtnBg: string;
  buyBtnBorder: string;
  buyBtnText: string;
  closeBtnBg: string;
  closeBtnBorder: string;
  closeBtnText: string;
  alertErrorBg: string;
  alertErrorBorder: string;
  alertErrorText: string;
  alertSuccessBg: string;
  alertSuccessBorder: string;
  alertSuccessText: string;
  heroBuyGradientStart: string;
  heroBuyGradientEnd: string;
  heroSellGradientStart: string;
  heroSellGradientEnd: string;
  heroBorder: string;
  heroDivider: string;
  sideBuyBg: string;
  sideBuyBorder: string;
  sideBuyText: string;
  sideSellBg: string;
  sideSellBorder: string;
  sideSellText: string;
  slSurfaceBg: string;
  slSurfaceBorder: string;
  slSoftBadgeBg: string;
  slSoftBadgeText: string;
  tpSurfaceBg: string;
  tpSurfaceBorder: string;
  tpSoftBadgeBg: string;
  tpSoftBadgeText: string;
  stepperBtnBg: string;
  segmentTrackBg: string;
  segmentActiveBg: string;
  segmentActiveBorder: string;
  presetChipBg: string;
  presetChipBorder: string;
  presetChipText: string;
  metricPillBg: string;
  metricPillBorder: string;
  primaryCtaGradientStart: string;
  primaryCtaGradientEnd: string;
  primaryCtaBorder: string;
  primaryCtaDisabledBg: string;
  primaryCtaDisabledBorder: string;
  primaryCtaDisabledText: string;
  dockBg: string;
  dockTopBorder: string;
  statusLiveDot: string;
  rrTrackBg: string;
  rrBadgeBg: string;
  rrBadgeBorder: string;
  rrBadgeText: string;
  inlineErrorText: string;
  profitText: string;
  lossText: string;
}

// Returns the full color set for the modify position sheet using app GDark/GLight tokens.
export function getModifyPositionPalette(isDark: boolean): ModifyPositionPalette {
  if (isDark) {
    return {
      backdrop: 'rgba(0, 0, 0, 0.72)',
      sheetBg: GDark.bg,
      sheetBorder: GDark.border,
      sheetTopBorder: GDark.borderHi,
      headerBg: GDark.bg,
      headerBorder: 'rgba(255, 255, 255, 0.07)',
      titleText: GDark.text,
      sideBadgeText: '#FFFFFF',
      metaText: GDark.textSub,
      closeIcon: GDark.text,
      toolbarBg: GDark.bgSecondary,
      toolbarBorder: GDark.borderSubtle,
      toolBtnBg: GDark.bgSecondary,
      toolBtnBorder: GDark.borderSubtle,
      toolBtnIcon: GDark.textSub,
      toolBtnActiveBg: '#2A2A2C',
      toolBtnActiveBorder: GDark.borderHi,
      toolBtnActiveIcon: GDark.text,
      chartBg: GDark.chart.background,
      chartAxisBg: '#181818',
      chartGrid: 'rgba(255, 255, 255, 0.055)',
      chartBorder: 'rgba(255, 255, 255, 0.08)',
      chartAxisText: GDark.textMuted,
      askColor: GDark.down,
      bidColor: GDark.up,
      domBg: GDark.bg,
      domHeaderBg: GDark.bgSecondary,
      domHeaderText: GDark.textSub,
      domBorder: GDark.border,
      domAskRowBg: 'rgba(239, 68, 68, 0.06)',
      domAskBestBg: 'rgba(239, 68, 68, 0.14)',
      domAskText: GDark.down,
      domAskBar: 'rgba(239, 68, 68, 0.28)',
      domAskBtnBorder: 'rgba(239, 68, 68, 0.45)',
      domBidRowBg: 'rgba(69, 151, 255, 0.06)',
      domBidBestBg: 'rgba(69, 151, 255, 0.14)',
      domBidText: GDark.up,
      domBidBar: 'rgba(69, 151, 255, 0.28)',
      domBidBtnBorder: 'rgba(69, 151, 255, 0.45)',
      domVolText: GDark.text,
      domSpreadBg: GDark.bgSecondary,
      domSpreadText: GDark.textSub,
      domSpreadBorder: GDark.border,
      domBtnBg: GDark.bgSecondary,
      labelText: GDark.textSub,
      unitText: GDark.textMuted,
      cardBg: GDark.bgSecondary,
      cardBorder: 'rgba(255, 255, 255, 0.08)',
      divider: 'rgba(255, 255, 255, 0.07)',
      recessedBg: '#151515',
      recessedBorder: 'rgba(255, 255, 255, 0.09)',
      slAccent: GDark.trading.loss,
      tpAccent: GDark.trading.profit,
      inputBg: '#151515',
      inputBorder: 'rgba(255, 255, 255, 0.10)',
      inputFocusBorder: GDark.accent,
      inputInvalidBorder: GDark.trading.loss,
      inputText: GDark.text,
      inputPlaceholder: GDark.textDimmed,
      inputDisabledBg: '#161616',
      inputDisabledText: GDark.textFaint,
      chipBg: 'rgba(255, 255, 255, 0.06)',
      chipBorder: 'rgba(255, 255, 255, 0.08)',
      chipText: GDark.textSub,
      deltaIncBg: 'rgba(69, 151, 255, 0.14)',
      deltaIncBorder: 'rgba(69, 151, 255, 0.42)',
      deltaIncText: '#93c5fd',
      deltaDecBg: 'rgba(245, 158, 11, 0.14)',
      deltaDecBorder: 'rgba(245, 158, 11, 0.42)',
      deltaDecText: '#fcd34d',
      partialCloseBg: 'rgba(52, 125, 255, 0.12)',
      partialCloseBorder: 'rgba(52, 125, 255, 0.28)',
      partialCloseText: '#5B95FF',
      quoteCardBg: GDark.bgSecondary,
      quoteCardBorder: 'rgba(255, 255, 255, 0.08)',
      quoteBidEmphasis: GDark.trading.loss,
      quoteAskEmphasis: GDark.trading.profit,
      quotePriceText: GDark.text,
      spreadPillBg: GDark.bg,
      spreadPillBorder: 'rgba(255, 255, 255, 0.09)',
      spreadPillText: GDark.textSub,
      modifyBtnBg: '#2A2A2D',
      modifyBtnBorder: 'rgba(255, 255, 255, 0.14)',
      modifyBtnText: '#FFFFFF',
      sellBtnBg: GDark.trading.sell.primary,
      sellBtnBorder: GDark.trading.sell.primary,
      sellBtnText: '#FFFFFF',
      buyBtnBg: GDark.trading.buy.primary,
      buyBtnBorder: GDark.trading.buy.primary,
      buyBtnText: '#FFFFFF',
      closeBtnBg: 'rgba(180, 125, 36, 0.16)',
      closeBtnBorder: '#B47D24',
      closeBtnText: '#FFFFFF',
      alertErrorBg: GDark.downGlow,
      alertErrorBorder: 'rgba(239, 68, 68, 0.42)',
      alertErrorText: '#FFFFFF',
      alertSuccessBg: GDark.upGlow,
      alertSuccessBorder: 'rgba(69, 151, 255, 0.42)',
      alertSuccessText: '#FFFFFF',
      heroBuyGradientStart: 'rgba(52, 125, 255, 0.13)',
      heroBuyGradientEnd: 'rgba(30, 30, 30, 0.96)',
      heroSellGradientStart: 'rgba(239, 68, 68, 0.13)',
      heroSellGradientEnd: 'rgba(30, 30, 30, 0.96)',
      heroBorder: 'rgba(255, 255, 255, 0.10)',
      heroDivider: 'rgba(255, 255, 255, 0.07)',
      sideBuyBg: 'rgba(52, 125, 255, 0.16)',
      sideBuyBorder: 'rgba(52, 125, 255, 0.36)',
      sideBuyText: '#60A5FA',
      sideSellBg: 'rgba(239, 68, 68, 0.16)',
      sideSellBorder: 'rgba(239, 68, 68, 0.36)',
      sideSellText: '#F87171',
      slSurfaceBg: 'rgba(239, 68, 68, 0.045)',
      slSurfaceBorder: 'rgba(239, 68, 68, 0.20)',
      slSoftBadgeBg: 'rgba(239, 68, 68, 0.14)',
      slSoftBadgeText: '#FCA5A5',
      tpSurfaceBg: 'rgba(69, 151, 255, 0.045)',
      tpSurfaceBorder: 'rgba(69, 151, 255, 0.20)',
      tpSoftBadgeBg: 'rgba(69, 151, 255, 0.14)',
      tpSoftBadgeText: '#93C5FD',
      stepperBtnBg: 'rgba(255, 255, 255, 0.045)',
      segmentTrackBg: '#171719',
      segmentActiveBg: '#2A2A2E',
      segmentActiveBorder: 'rgba(255, 255, 255, 0.12)',
      presetChipBg: 'rgba(255, 255, 255, 0.045)',
      presetChipBorder: 'rgba(255, 255, 255, 0.09)',
      presetChipText: GDark.textSub,
      metricPillBg: 'rgba(255, 255, 255, 0.05)',
      metricPillBorder: 'rgba(255, 255, 255, 0.08)',
      primaryCtaGradientStart: '#4B8DFF',
      primaryCtaGradientEnd: '#2563EB',
      primaryCtaBorder: 'rgba(147, 197, 253, 0.35)',
      primaryCtaDisabledBg: '#242427',
      primaryCtaDisabledBorder: 'rgba(255, 255, 255, 0.08)',
      primaryCtaDisabledText: 'rgba(235, 235, 245, 0.45)',
      dockBg: '#161618',
      dockTopBorder: 'rgba(255, 255, 255, 0.08)',
      statusLiveDot: '#22C55E',
      rrTrackBg: 'rgba(255, 255, 255, 0.08)',
      rrBadgeBg: 'rgba(52, 125, 255, 0.14)',
      rrBadgeBorder: 'rgba(52, 125, 255, 0.30)',
      rrBadgeText: '#93C5FD',
      inlineErrorText: '#FCA5A5',
      profitText: GDark.trading.profit,
      lossText: GDark.trading.loss,
    };
  }

  return {
    backdrop: 'rgba(15, 23, 42, 0.45)',
    sheetBg: GLight.bg,
    sheetBorder: GLight.border,
    sheetTopBorder: GLight.borderMedium,
    headerBg: GLight.bg,
    headerBorder: GLight.border,
    titleText: GLight.text,
    sideBadgeText: '#FFFFFF',
    metaText: GLight.textMuted,
    closeIcon: GLight.text,
    toolbarBg: GLight.bgSecondary,
    toolbarBorder: GLight.border,
    toolBtnBg: GLight.glass2,
    toolBtnBorder: GLight.border,
    toolBtnIcon: GLight.textSub,
    toolBtnActiveBg: GLight.glass1,
    toolBtnActiveBorder: GLight.borderHi,
    toolBtnActiveIcon: GLight.text,
    chartBg: GLight.glass2,
    chartAxisBg: '#F8FAFC',
    chartGrid: 'rgba(15, 23, 42, 0.06)',
    chartBorder: GLight.border,
    chartAxisText: GLight.textMuted,
    askColor: GLight.trading.sell.primary,
    bidColor: GLight.trading.buy.primary,
    domBg: GLight.glass2,
    domHeaderBg: GLight.glass1,
    domHeaderText: GLight.textSub,
    domBorder: GLight.border,
    domAskRowBg: '#FFF5F5',
    domAskBestBg: '#FEE2E2',
    domAskText: GLight.trading.sell.primary,
    domAskBar: 'rgba(220, 38, 38, 0.12)',
    domAskBtnBorder: GLight.trading.sell.primary,
    domBidRowBg: '#EFF6FF',
    domBidBestBg: '#DBEAFE',
    domBidText: GLight.trading.profit,
    domBidBar: 'rgba(29, 78, 216, 0.12)',
    domBidBtnBorder: GLight.trading.profit,
    domVolText: GLight.text,
    domSpreadBg: GLight.glass1,
    domSpreadText: GLight.textSub,
    domSpreadBorder: GLight.border,
    domBtnBg: GLight.glass2,
    labelText: GLight.textSub,
    unitText: GLight.textMuted,
    cardBg: GLight.glass2,
    cardBorder: GLight.border,
    divider: GLight.borderSubtle,
    recessedBg: GLight.inputBg,
    recessedBorder: GLight.border,
    slAccent: GLight.trading.loss,
    tpAccent: GLight.trading.profit,
    inputBg: GLight.inputBg,
    inputBorder: GLight.border,
    inputFocusBorder: GLight.trading.buy.primary,
    inputInvalidBorder: GLight.trading.loss,
    inputText: GLight.text,
    inputPlaceholder: GLight.textDimmed,
    inputDisabledBg: GLight.borderSubtle,
    inputDisabledText: GLight.textMuted,
    chipBg: GLight.glass1,
    chipBorder: GLight.border,
    chipText: GLight.textSub,
    deltaIncBg: 'rgba(37, 99, 235, 0.10)',
    deltaIncBorder: 'rgba(37, 99, 235, 0.32)',
    deltaIncText: '#2457a7',
    deltaDecBg: 'rgba(217, 119, 6, 0.10)',
    deltaDecBorder: 'rgba(217, 119, 6, 0.35)',
    deltaDecText: '#92400e',
    partialCloseBg: 'rgba(37, 99, 235, 0.08)',
    partialCloseBorder: 'rgba(37, 99, 235, 0.22)',
    partialCloseText: GLight.trading.buy.primary,
    quoteCardBg: GLight.glass2,
    quoteCardBorder: GLight.border,
    quoteBidEmphasis: GLight.trading.loss,
    quoteAskEmphasis: GLight.trading.profit,
    quotePriceText: GLight.text,
    spreadPillBg: GLight.inputBg,
    spreadPillBorder: GLight.border,
    spreadPillText: GLight.textSub,
    modifyBtnBg: '#111827',
    modifyBtnBorder: '#111827',
    modifyBtnText: '#FFFFFF',
    sellBtnBg: GLight.trading.sell.primary,
    sellBtnBorder: GLight.trading.sell.primary,
    sellBtnText: '#FFFFFF',
    buyBtnBg: GLight.trading.buy.primary,
    buyBtnBorder: GLight.trading.buy.primary,
    buyBtnText: '#FFFFFF',
    closeBtnBg: 'rgba(120, 53, 15, 0.08)',
    closeBtnBorder: '#78350F',
    closeBtnText: '#78350F',
    alertErrorBg: GLight.downGlow,
    alertErrorBorder: 'rgba(220, 38, 38, 0.35)',
    alertErrorText: '#B91C1C',
    alertSuccessBg: GLight.upGlow,
    alertSuccessBorder: 'rgba(29, 78, 216, 0.35)',
    alertSuccessText: GLight.trading.profit,
    heroBuyGradientStart: 'rgba(37, 99, 235, 0.08)',
    heroBuyGradientEnd: '#FFFFFF',
    heroSellGradientStart: 'rgba(220, 38, 38, 0.07)',
    heroSellGradientEnd: '#FFFFFF',
    heroBorder: GLight.border,
    heroDivider: GLight.borderSubtle,
    sideBuyBg: 'rgba(37, 99, 235, 0.10)',
    sideBuyBorder: 'rgba(37, 99, 235, 0.25)',
    sideBuyText: GLight.trading.buy.primary,
    sideSellBg: 'rgba(220, 38, 38, 0.10)',
    sideSellBorder: 'rgba(220, 38, 38, 0.25)',
    sideSellText: GLight.trading.sell.primary,
    slSurfaceBg: 'rgba(220, 38, 38, 0.03)',
    slSurfaceBorder: 'rgba(220, 38, 38, 0.16)',
    slSoftBadgeBg: 'rgba(220, 38, 38, 0.09)',
    slSoftBadgeText: '#B91C1C',
    tpSurfaceBg: 'rgba(29, 78, 216, 0.03)',
    tpSurfaceBorder: 'rgba(29, 78, 216, 0.16)',
    tpSoftBadgeBg: 'rgba(29, 78, 216, 0.09)',
    tpSoftBadgeText: '#1D4ED8',
    stepperBtnBg: 'rgba(15, 23, 42, 0.035)',
    segmentTrackBg: '#E8ECF4',
    segmentActiveBg: '#FFFFFF',
    segmentActiveBorder: 'rgba(15, 23, 42, 0.08)',
    presetChipBg: '#F4F6FA',
    presetChipBorder: '#E2E8F0',
    presetChipText: GLight.textSub,
    metricPillBg: '#F1F5F9',
    metricPillBorder: '#E2E8F0',
    primaryCtaGradientStart: '#3B82F6',
    primaryCtaGradientEnd: '#1D4ED8',
    primaryCtaBorder: 'rgba(29, 78, 216, 0.30)',
    primaryCtaDisabledBg: '#E5E7EB',
    primaryCtaDisabledBorder: '#D1D5DB',
    primaryCtaDisabledText: '#6B7280',
    dockBg: '#FFFFFF',
    dockTopBorder: GLight.border,
    statusLiveDot: '#16A34A',
    rrTrackBg: '#E5E7EB',
    rrBadgeBg: 'rgba(37, 99, 235, 0.09)',
    rrBadgeBorder: 'rgba(37, 99, 235, 0.22)',
    rrBadgeText: '#1D4ED8',
    inlineErrorText: '#DC2626',
    profitText: GLight.trading.profit,
    lossText: GLight.trading.loss,
  };
}
