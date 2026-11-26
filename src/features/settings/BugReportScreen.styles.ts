// =============================================================================
// FILE: src/features/settings/BugReportScreen.styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Builds the light-mode and dark-mode StyleSheet (`makeBugReportStyles`) for
// BugReportScreen, covering the report form inputs, category/severity picker
// bottom sheets, attachment rows, upload progress bar, and submission receipt.
// =============================================================================

import { StyleSheet } from 'react-native';
import { GDark, GLight } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Builds theme-colored styles for the Bug Report form, attachment rows, progress bar, receipt, and option sheet.
export const makeBugReportStyles = (dark: boolean) => {
  // Light and dark color palette shared across all sections of the bug-report UI.
  const c = {
    bg: dark ? GDark.bg : GLight.bg,
    surface: dark ? GDark.glass2 : GLight.glass2,
    sheet: dark ? GDark.glass2 : GLight.glass2,
    input: dark ? '#161616' : '#F7F9FC',
    text: dark ? '#F5F5F7' : '#182230',
    soft: dark ? '#D1D1D6' : '#344054',
    muted: dark ? '#A5A5AE' : '#667085',
    border: dark ? '#303034' : '#E5E7EB',
    accent: dark ? GDark.accent : '#2563EB',
    accentSoft: dark ? '#19263D' : '#EEF4FF',
    positive: dark ? GDark.trading.profit : GLight.trading.profit,
    error: dark ? '#FDA29B' : '#B42318',
  };

  return StyleSheet.create({
    // ── Screen container, header bar, intro copy, and card wrappers ──────────
    flex: { flex: 1, minWidth: 0 },
    screen: { flex: 1, backgroundColor: c.bg },
    accent: { color: c.accent },
    placeholder: { color: dark ? '#92929D' : '#7B8493' },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border, backgroundColor: c.surface },
    back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, minWidth: 0, color: c.text, fontSize: FONT_SIZE.title, lineHeight: 24, fontWeight: FONT_WEIGHT.uiSemibold, textAlign: 'center' },
    headerSpacer: { width: 44 },
    content: { width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24, gap: 16 },
    intro: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
    introHelp: { flex: 1, color: c.soft, fontSize: FONT_SIZE.base, lineHeight: 21, textAlign: 'center' },
    card: { padding: 16, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
    sectionDivider: { padding: 16, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
    sectionHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 18 },
    sectionTitle: { color: c.text, fontSize: FONT_SIZE.xl, lineHeight: 22, fontWeight: FONT_WEIGHT.uiSemibold },
    optionalBadge: { color: c.muted, fontSize: FONT_SIZE.xs, lineHeight: 17, fontWeight: FONT_WEIGHT.regular },
    help: { color: c.muted, fontSize: FONT_SIZE.sm, lineHeight: 18 },
    fieldHelp: { color: c.muted, fontSize: FONT_SIZE.xs, lineHeight: 17, marginTop: 6, textAlign: 'right', fontVariant: ['tabular-nums'] },

    // ── Loading/error banners, form inputs, and category/severity rows ───────
    loading: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 10, backgroundColor: c.surface },
    errorPanel: { padding: 14, borderRadius: 10, borderWidth: 1, borderColor: `${c.error}66`, backgroundColor: dark ? '#2C1C1C' : '#FFF5F4' },
    errorTitle: { color: c.error, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium, lineHeight: 19 },
    error: { color: c.error, fontSize: FONT_SIZE.sm, lineHeight: 18, marginTop: 6 },
    field: { marginBottom: 20 },
    label: { color: c.soft, fontSize: FONT_SIZE.base, lineHeight: 20, fontWeight: FONT_WEIGHT.medium, marginBottom: 8 },
    input: { minHeight: 50, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.input, color: c.text, fontSize: FONT_SIZE.lg, lineHeight: 22, paddingHorizontal: 12, paddingVertical: 12 },
    inputFocused: { borderColor: c.accent, backgroundColor: c.surface },
    inputError: { borderColor: c.error },
    multiline: { minHeight: 112 },
    large: { minHeight: 112 },
    selectorGroup: { backgroundColor: c.input, borderRadius: 10, borderWidth: 1, borderColor: c.border, overflow: 'hidden' },
    selectorDivider: { height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginHorizontal: 14 },
    selectorRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 14, gap: 10 },
    selectorLabel: { color: c.soft, fontSize: FONT_SIZE.base, lineHeight: 21, fontWeight: FONT_WEIGHT.medium, flexShrink: 1, flexBasis: '35%', minWidth: 0 },
    selectorValue: { color: c.accent, fontSize: FONT_SIZE.base, lineHeight: 21, fontWeight: FONT_WEIGHT.regular, flexShrink: 1, textAlign: 'right', textTransform: 'capitalize' },
    selectValueWrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flex: 1, minWidth: 0, gap: 10 },
    selectorError: { color: c.error, fontSize: FONT_SIZE.sm, lineHeight: 18, paddingHorizontal: 14, paddingBottom: 12 },

    // ── Attachments list, sticky submit footer, and upload progress bar ──────
    file: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 12, borderWidth: 1, borderColor: c.border, borderRadius: 10, backgroundColor: c.input, marginBottom: 10, overflow: 'hidden' },
    fileIcon: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
    fileName: { color: c.text, fontSize: FONT_SIZE.base, lineHeight: 20, fontWeight: FONT_WEIGHT.regular },
    fileSize: { color: c.muted, fontSize: FONT_SIZE.xs, lineHeight: 17, marginTop: 2 },
    removeFile: { width: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    attach: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, marginTop: 10, borderWidth: 1, borderColor: c.border, borderRadius: 10, backgroundColor: c.input },
    attachTitle: { flexShrink: 1, color: c.accent, fontSize: FONT_SIZE.base, lineHeight: 21, fontWeight: FONT_WEIGHT.medium },
    footer: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, backgroundColor: c.surface },
    uploadStatus: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 4, width: '100%', maxWidth: 560, alignSelf: 'center' },
    progress: { height: 3, borderRadius: 3, backgroundColor: c.border, marginBottom: 12, overflow: 'hidden' },
    progressFill: { height: '100%', backgroundColor: c.accent, borderRadius: 3 },
    progressLabel: { color: c.accent, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] },
    send: { minHeight: 52, flexDirection: 'row', gap: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: c.accent, paddingHorizontal: 22, paddingVertical: 14, width: '100%', maxWidth: 560, alignSelf: 'center' },
    sendPressed: { backgroundColor: '#1D4ED8' },
    pressed: { backgroundColor: c.accentSoft },
    disabled: { opacity: 0.45 },
    sendText: { color: '#FFFFFF', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 22 },

    // ── Submission receipt screen, preview actions, and option picker sheet ──
    successContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, paddingVertical: 36 },
    successIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: dark ? GDark.upGlow : GLight.upGlow },
    successTitle: { color: c.positive, fontSize: FONT_SIZE.hero, lineHeight: 32, fontWeight: FONT_WEIGHT.semibold, textAlign: 'center', marginTop: 20 },
    successHelp: { color: c.muted, fontSize: FONT_SIZE.base, lineHeight: 22, textAlign: 'center', marginTop: 12, maxWidth: 330 },
    referenceCard: { padding: 20, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.input, width: '100%', maxWidth: 340, marginTop: 28, alignItems: 'center' },
    metaLabel: { color: c.muted, fontSize: FONT_SIZE.xs, lineHeight: 17, fontWeight: FONT_WEIGHT.regular, letterSpacing: 0.7 },
    reportId: { color: c.text, fontSize: FONT_SIZE.xl, lineHeight: 24, fontWeight: FONT_WEIGHT.semibold, marginTop: 8, textAlign: 'center' },
    previewActions: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, backgroundColor: c.surface },
    modal: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: { backgroundColor: c.sheet, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 8, width: '100%', maxWidth: 600, alignSelf: 'center' },
    sheetHandle: { width: 36, height: 4, borderRadius: 2, backgroundColor: dark ? '#54545C' : '#D0D5DD', alignSelf: 'center', marginBottom: 8 },
    sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 8, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    sheetTitle: { color: c.text, fontSize: FONT_SIZE.title, lineHeight: 25, fontWeight: FONT_WEIGHT.medium, flex: 1, minWidth: 0 },
    sheetOptions: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, gap: 4 },
    optionRow: { minHeight: 54, flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 14, paddingVertical: 14, borderRadius: 8 },
    optionSelected: { backgroundColor: c.accentSoft },
    optionText: { flex: 1, color: c.text, fontSize: FONT_SIZE.lg, lineHeight: 22, textTransform: 'capitalize' },
    selectedText: { color: c.accent, fontWeight: FONT_WEIGHT.uiSemibold },
  });
};
