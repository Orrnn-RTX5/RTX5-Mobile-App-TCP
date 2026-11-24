// =============================================================================
// FILE: styles.ts
//
// What this file does:
// All the styles (colours, sizes, spacing) of the Objects screen and its editors, for dark and
// light mode.
//
// Groups, in order:
// 1. Page, header and section titles.
// 2. Panels (the rounded white/dark cards) and list rows.
// 3. Count badge, "Hidden" and "Locked" pills, empty state and footer hint.
// 4. Style editor: line preview, colour swatches, steppers (- value +) and segmented buttons.
// 5. Editor rows, text boxes and buttons (named "fib..." but also used by the Elliott wave, XABCD
//    and risk/reward editors).
// 6. The rename pop-up dialog.
//
// Used by ObjectsScreen, ObjectsHomeView, ObjectsLaunchPage and the row components.
// =============================================================================

import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

/**
 * Builds the style sheet for dark or light mode. The theme colours argument is not used yet.
 */
export function makeObjectsScreenStyles(_T: ThemeColors, isDark: boolean) {
  // Shared colours: page background, card surface, borders, main and secondary text, dividers.
  const screenBg = isDark ? '#121212' : '#F2F4F8';
  const surface = isDark ? '#1E1E1E' : '#FFFFFF';
  const border = isDark ? 'rgba(148,163,184,0.18)' : 'rgba(15,23,42,0.08)';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';
  const secondaryText = isDark ? '#94A3B8' : '#64748B';
  const divider = isDark ? 'rgba(148,163,184,0.18)' : 'rgba(15,23,42,0.08)';

  return StyleSheet.create({
    // The whole page.
    screen: { backgroundColor: screenBg },

    // Top bar: back button, centred title, action button (+ or check mark), and a subtitle below.
    header: { paddingHorizontal: 16, paddingBottom: 14, backgroundColor: screenBg },

    // Row with the back button, title and action button.
    headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },

    // Square tap area of the header buttons.
    headerButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },

    // Centred title on one line.
    headerTitle: {
      flex: 1, textAlign: 'center',
      color: isDark ? '#F8FAFC' : '#0F172A',
      fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.medium, paddingHorizontal: 8,
    },

    // Small grey subtitle under the title.
    headerSubtitle: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular, textAlign: 'center', marginTop: 4,
    },

    // Small grey capital titles above each section ("ACTIONS", "CONTROLS"...).
    sectionLabel: {
      color: isDark ? '#94A3B8' : '#64748B',
      fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.7, textTransform: 'uppercase',
      marginTop: 20, marginBottom: 8, paddingHorizontal: 16,
    },

    // The rounded card that holds a group of rows, and the thin divider between rows.
    panel: {
      marginHorizontal: 16, backgroundColor: surface,
      borderRadius: 14, borderWidth: 1, borderColor: border, overflow: 'hidden',
    },

    // Thin line between rows, starting after the icon.
    panelDivider: {
      height: StyleSheet.hairlineWidth, backgroundColor: divider, marginLeft: 64,
    },

    // Row layouts: action rows, drawing rows and switch rows. Pressed rows get a light tint.
    actionRow: {
      minHeight: 68, paddingHorizontal: 14,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    },

    // One drawing row in the list.
    objectRow: {
      minHeight: 70, paddingHorizontal: 14,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    },

    // A row with a switch.
    toggleRow: {
      minHeight: 64, paddingHorizontal: 14,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
    },

    // Light tint while a row is pressed.
    rowPressed: { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.03)' },

    // Left side of a row: the icon box and the title/description text.
    rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 },

    // Rounded square behind a row icon.
    rowIconWrap: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37,99,235,0.18)' : 'rgba(37,99,235,0.08)',
    },

    // Title and description of a row; they shrink and cut with "..." when too long.
    rowCopy: { flex: 1, minWidth: 0 },
    rowTitle: { color: primaryText, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.medium },
    rowSubtitle: { color: secondaryText, fontSize: FONT_SIZE.sm, marginTop: 2 },

    // The "Main chart" title with the round blue count badge of drawings.
    objectsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 16 },

    // Round blue badge with the number of drawings.
    countBadge: {
      minWidth: 24, height: 24, paddingHorizontal: 8, borderRadius: 12,
      backgroundColor: isDark ? 'rgba(59,130,246,0.16)' : 'rgba(59,130,246,0.12)',
      alignItems: 'center', justifyContent: 'center', marginTop: 12,
    },

    countText: { color: '#2563EB', fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },

    // Right side of a drawing row, with the grey "Hidden" pill and the orange "Locked" pill.
    objectRowRight: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 12 },

    // Grey "Hidden" pill.
    hiddenPill: {
      paddingHorizontal: 8, height: 22, borderRadius: 11,
      backgroundColor: isDark ? 'rgba(100,116,139,0.18)' : 'rgba(100,116,139,0.12)',
      alignItems: 'center', justifyContent: 'center',
    },

    hiddenPillText: { color: secondaryText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium },

    // Orange "Locked" pill.
    lockedPill: {
      paddingHorizontal: 8, height: 22, borderRadius: 11,
      backgroundColor: isDark ? 'rgba(245,158,11,0.18)' : 'rgba(245,158,11,0.12)',
      alignItems: 'center', justifyContent: 'center',
    },

    lockedPillText: { color: isDark ? '#FBBF24' : '#B45309', fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium },

    // The card shown when the chart has no drawings, and the hint text at the bottom of the list.
    emptyPanel: {
      alignItems: 'center', justifyContent: 'center',
      paddingVertical: 32, paddingHorizontal: 24,
      backgroundColor: surface,
    },

    // Title and text of the empty message.
    emptyTitle: { color: primaryText, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, marginTop: 12 },
    emptySubtitle: {
      color: secondaryText, fontSize: FONT_SIZE.md,
      textAlign: 'center', marginTop: 6, lineHeight: 18,
    },

    // Small hint under the drawing list.
    footerHint: {
      color: isDark ? '#64748B' : '#94A3B8',
      fontSize: FONT_SIZE.sm, textAlign: 'center',
      paddingHorizontal: 24, marginTop: 12,
    },

    // Style editor: preview of the line with the colour circle and the sample line.
    stylePreviewPanel: {
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 14,
    },

    // Name of the drawing and the colour circle, side by side.
    stylePreviewHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    stylePreviewCopy: { flex: 1, minWidth: 0 },

    // Circle filled with the current colour.
    styleColorPill: {
      width: 34,
      height: 34,
      borderRadius: 17,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.12)',
    },

    // Light strip that holds the sample line.
    stylePreviewLineTrack: {
      height: 42,
      borderRadius: 8,
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.035)',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 18,
    },

    // The sample line (its colour, width and type are set on the screen).
    stylePreviewLine: {
      width: '100%',
      height: 1,
    },

    // Colour choices: a wrapping row of round swatches.
    colorSwatchPanel: {
      padding: 14,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
    },

    // One round colour choice.
    colorSwatch: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.10)',
    },

    // Stronger border so the white swatch is visible on a light card.
    colorSwatchLight: {
      borderColor: isDark ? 'rgba(255,255,255,0.42)' : 'rgba(15,23,42,0.22)',
    },

    // Blue ring around the chosen colour.
    colorSwatchActive: {
      borderWidth: 2,
      borderColor: '#2563EB',
    },

    // Rows with a stepper (minus, value, plus) and blocks with a label and a control.
    styleControlsPanel: {
      overflow: 'hidden',
    },

    // Row with a label and a stepper.
    styleStepperRow: {
      minHeight: 64,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    // Block with a label above a control.
    styleControlBlock: {
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 10,
    },

    // Label text of a control.
    styleControlLabel: {
      color: primaryText,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.medium,
    },

    // The stepper: two buttons with the value between them.
    stepperControl: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 8,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.10)',
      overflow: 'hidden',
      backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(248,250,252,0.9)',
    },

    // The minus and plus buttons, and the value text between them.
    stepperButton: {
      width: 42,
      height: 38,
      alignItems: 'center',
      justifyContent: 'center',
    },

    stepperValue: {
      width: 58,
      textAlign: 'center',
      color: primaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // A row of joined buttons where one is chosen (for example solid / dashed / dotted).
    segmentedControl: {
      minHeight: 38,
      flexDirection: 'row',
      borderRadius: 8,
      padding: 3,
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.06)',
      gap: 3,
    },

    // One button of the joined row; the chosen one is highlighted.
    segmentItem: {
      flex: 1,
      minHeight: 32,
      borderRadius: 6,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
    },

    segmentItemActive: {
      backgroundColor: isDark ? 'rgba(59,130,246,0.28)' : '#FFFFFF',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(96,165,250,0.42)' : 'rgba(37,99,235,0.18)',
    },

    // Button text; brighter blue when chosen.
    segmentText: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    segmentTextActive: {
      color: isDark ? '#BFDBFE' : '#1D4ED8',
    },

    // Editor list rows (Fibonacci levels, Elliott waves, XABCD ratios and presets). The selected
    // row is tinted.
    fibLevelRow: {
      minHeight: 66,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    // Tint of the selected row.
    fibLevelRowSelected: {
      backgroundColor: isDark ? 'rgba(59,130,246,0.10)' : 'rgba(37,99,235,0.06)',
    },

    // Small round dot in the level's colour.
    fibLevelColorDot: {
      width: 16,
      height: 16,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.10)',
    },

    // Right side of a row: check mark and switch.
    fibLevelRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginLeft: 10,
    },

    // Button bar under an editor list (for example "Add level" / "Reset"), split by a thin line.
    fibActionPanel: {
      marginTop: 12,
      flexDirection: 'row',
      minHeight: 50,
    },

    // One button of the button bar: icon and blue text.
    fibActionButton: {
      flex: 1,
      minHeight: 50,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 12,
    },

    fibActionText: {
      color: '#2563EB',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Thin upright line between two buttons.
    fibActionDivider: {
      width: StyleSheet.hairlineWidth,
      backgroundColor: divider,
    },

    // Row with a label and a text box or value (used by all editors).
    fibInputRow: {
      minHeight: 64,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },

    // The text box itself, text aligned to the right.
    fibTextInput: {
      minWidth: 118,
      maxWidth: 170,
      minHeight: 40,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.10)',
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
      color: primaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      paddingHorizontal: 12,
      textAlign: 'right',
    },

    // Red delete button; grey and faded when deleting is not allowed.
    fibDeleteButton: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 14,
    },

    // Faded look and grey text when deleting is not allowed.
    fibDeleteButtonDisabled: {
      opacity: 0.62,
    },

    // Red text of the delete button.
    fibDeleteText: {
      color: '#EF4444',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    fibDeleteTextDisabled: {
      color: isDark ? '#64748B' : '#94A3B8',
    },

    // Rename pop-up: dark see-through background, a full-size tap area behind the card that closes
    // it, and the card itself.
    renameModalOverlay: {
      flex: 1,
      justifyContent: 'center',
      paddingHorizontal: 24,
      backgroundColor: 'rgba(15,23,42,0.48)',
    },

    // Full-size tap area behind the card; tapping it closes the pop-up.
    renameModalBackdrop: {
      ...StyleSheet.absoluteFillObject,
    },

    // The card in the middle.
    renameModalSheet: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148,163,184,0.2)' : 'rgba(15,23,42,0.1)',
      backgroundColor: surface,
      padding: 18,
      gap: 12,
    },

    // Title and subtitle of the rename pop-up.
    renameModalTitle: {
      color: primaryText,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      textAlign: 'center',
    },

    renameModalSubtitle: {
      color: secondaryText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'center',
    },

    // The text box for the new name.
    renameInput: {
      minHeight: 48,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(148,163,184,0.26)' : 'rgba(15,23,42,0.12)',
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC',
      color: primaryText,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.regular,
      paddingHorizontal: 14,
    },

    // Cancel and Save buttons. Save is blue, or grey when the name cannot be saved.
    renameModalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 2,
    },

    // Shape of the Cancel and Save buttons.
    renameModalButton: {
      minWidth: 88,
      height: 42,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
    },

    // Grey Cancel text.
    renameModalCancelText: {
      color: secondaryText,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Blue Save button, and its grey disabled look.
    renameModalSaveButton: {
      backgroundColor: '#2563EB',
    },

    renameModalSaveDisabled: {
      backgroundColor: isDark ? 'rgba(100,116,139,0.24)' : 'rgba(148,163,184,0.28)',
    },

    // White Save text, and grey text when disabled.
    renameModalSaveText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    renameModalSaveTextDisabled: {
      color: isDark ? '#94A3B8' : '#64748B',
    },
  });
}

/**
 * The type of the style sheet, so components can receive it as a prop.
 */
export type ObjectsScreenStyles = ReturnType<typeof makeObjectsScreenStyles>;
