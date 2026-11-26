// =============================================================================
// FILE: src/features/settings/BrokersScreen/styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines the shared StyleSheet factory (`makeBrokersStyles`) used by the
// BrokerSubComponents helper UI elements (filter pills, metadata badges, logo
// boxes, detail stats, and broker card modals) based on the active theme colors.
// =============================================================================

import { StyleSheet } from 'react-native';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/index';
import type { ThemeColors } from '../../../ui/theme/glass';

// Builds theme-colored styles for broker subcomponents (search header, cards, badges, and detail popup).
export const makeBrokersStyles = (T: ThemeColors) => StyleSheet.create({
  // ── Page container, header card, search box, and filter pills ────────────
  page: { flex: 1 },
  headerCard: {
    marginTop: spacing.md, marginHorizontal: spacing.md,
    borderRadius: 14, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass1, padding: spacing.md,
  },

  title: { color: T.text, fontSize: FONT_SIZE.displaySm, fontWeight: FONT_WEIGHT.bold, textAlign: 'center' },
  subtitle: { marginTop: 4, color: T.textSub, fontSize: FONT_SIZE.sm, textAlign: 'center' },
  searchWrap: {
    marginTop: spacing.md, borderRadius: 12, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass2, minHeight: 44, paddingHorizontal: 12,
    flexDirection: 'row', alignItems: 'center',
  },

  search: { flex: 1, marginLeft: 7, color: T.text, fontSize: FONT_SIZE.xl, paddingVertical: 8 },
  filterRow: { marginTop: spacing.sm, flexDirection: 'row', marginRight: -spacing.sm },
  filterPill: {
    marginRight: spacing.sm, borderRadius: 999, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass2, paddingHorizontal: 12, paddingVertical: 6,
  },

  filterPillActive: { borderColor: T.borderHi, backgroundColor: T.glass3 },
  filterLabel: { color: T.textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
  filterLabelActive: { color: T.text },
  resultMeta: {
    marginTop: spacing.sm, color: T.textSub, fontSize: FONT_SIZE.xs,
    textTransform: 'uppercase', letterSpacing: 0.8,
  },

  // ── Broker list rows, logo thumbnails, metadata chips, and empty state ───
  listContent: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.md,
    paddingBottom: spacing.xl + spacing.md,
  },

  rowCard: {
    borderRadius: 12, borderWidth: 1, borderColor: T.border, backgroundColor: T.glass1,
    padding: 10, flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm,
  },

  logoImageWrap: {
    width: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
  },

  logoImage: { width: 30, height: 30 },
  logoFallback: {
    width: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass2, alignItems: 'center', justifyContent: 'center',
  },

  rowMain: { flex: 1, marginLeft: 10, marginRight: 8 },
  rowTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  name: { flex: 1, color: T.text, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.semibold, paddingRight: 8 },
  server: { marginTop: 2, color: T.textSub, fontSize: FONT_SIZE.md },
  metaRow: { marginTop: 6, flexDirection: 'row', flexWrap: 'wrap' },
  metaBadge: {
    marginRight: 6, marginBottom: 5, borderRadius: 999, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass2, flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 8, paddingVertical: 3,
  },

  metaBadgeText: { marginLeft: 4, color: T.textMuted, fontSize: FONT_SIZE.xs },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeBlue: { backgroundColor: T.accentGlow },
  badgeText: {
    color: T.accent, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.4, textTransform: 'uppercase',
  },

  infoButton: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  emptyState: { marginTop: 28, alignItems: 'center' },
  emptyText: { marginTop: 8, color: T.textMuted, fontSize: FONT_SIZE.md },

  // ── Broker detail bottom popup, stat tiles, and action buttons ───────────
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'flex-end', padding: spacing.md,
  },

  modalCard: {
    borderRadius: 16, borderWidth: 1, borderColor: T.borderHi,
    backgroundColor: T.glass1, padding: spacing.md,
  },

  modalHeader: { flexDirection: 'row', alignItems: 'center' },
  modalTitleWrap: { flex: 1, marginHorizontal: spacing.sm },
  modalTitle: { color: T.text, fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.semibold },
  modalSub: { marginTop: 2, color: T.textSub, fontSize: FONT_SIZE.sm },
  modalStatsRow: { marginTop: spacing.md, flexDirection: 'row', marginRight: -spacing.sm },
  detailStat: {
    flex: 1, marginRight: spacing.sm, borderRadius: 10, borderWidth: 1, borderColor: T.border,
    backgroundColor: T.glass2, paddingVertical: 7, paddingHorizontal: 8,
  },

  detailLabel: { color: T.textMuted, fontSize: FONT_SIZE.micro, textTransform: 'uppercase', letterSpacing: 0.6 },
  detailValue: { marginTop: 3, color: T.text, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium },
  primaryButton: {
    marginTop: spacing.md, borderRadius: 11, backgroundColor: T.accent,
    minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
  },

  primaryButtonText: { marginLeft: 6, color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold },
  secondaryButton: {
    marginTop: spacing.sm, borderRadius: 11, borderWidth: 1, borderColor: T.borderHi,
    backgroundColor: T.glass2, minHeight: 44, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center',
  },

  secondaryButtonText: { marginLeft: 6, color: T.accent, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold },
  linkRow: {
    marginTop: spacing.sm, flexDirection: 'row',
    alignSelf: 'center', alignItems: 'center', paddingVertical: 4,
  },

  linkText: { marginLeft: 5, color: T.textSub, fontSize: FONT_SIZE.md },
  pressed: { opacity: 0.85 },
});

export type BrokersStyles = ReturnType<typeof makeBrokersStyles>;
