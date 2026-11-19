// =============================================================================
// FILE: src/features/settings/SettingsEnterpriseScreen.styles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides the shared theme-aware StyleSheet (`makeSettingsEnterpriseScreenStyles`)
// and header gradient colors (`getHeaderGradient`) used by all components in
// SettingsEnterpriseComponents.tsx.
// =============================================================================

import { StyleSheet } from 'react-native';
import type { ThemeColors } from '../../ui/theme/glass';
import { radius, spacing } from '../../ui/theme/index';

// Shared amber highlight token used for caution states in enterprise info screens.
export const SETTINGS_WARNING = '#F59E0B';

// Returns the 3-stop background gradient colors for the top command header card.
export const getHeaderGradient = (isDark: boolean): readonly [string, string, string] =>
  (isDark
    ? ['#1E1E1E', '#1E1E1E', '#1E1E1E']
    : ['#FFFFFF', '#F8FAFC', '#EEF2F7']) as readonly [string, string, string];

// Builds the shared enterprise settings stylesheet for the active dark or light theme.
export const makeSettingsEnterpriseScreenStyles = (T: ThemeColors, isDark: boolean) => StyleSheet.create({
  // --- Scroll Containers ---
  list: {
    flex: 1,
  },

  listContent: {
    paddingBottom: spacing.xl,
  },

  scroll: {
    flex: 1,
  },

  scrollContent: {
    paddingBottom: spacing.xl,
  },

  // --- Command Hero Header & Status Badge ---
  commandHeader: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: T.border,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: isDark ? 0.26 : 0.06,
    shadowRadius: 18,
    elevation: 3,
  },

  commandHeaderGradient: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },

  headerAccentBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
    backgroundColor: T.accent,
  },

  centeredHeaderRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
  },

  headerSide: {
    width: 96,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },

  headerSideRight: {
    width: 96,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },

  headerCenter: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },

  headerIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.lg,
    backgroundColor: T.accentGlow,
    borderWidth: 1,
    borderColor: T.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },

  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },

  eyebrowBullet: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: T.accent,
  },

  eyebrow: {
    color: T.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0,
    textTransform: 'uppercase',
    textAlign: 'center',
  },

  title: {
    color: T.text,
    fontSize: 21,
    lineHeight: 27,
    fontWeight: '500',
    letterSpacing: 0,
    textAlign: 'center',
  },

  headerSubtitle: {
    color: T.textMuted,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
    letterSpacing: 0,
    textAlign: 'center',
  },

  statusBadge: {
    maxWidth: 96,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)',
    borderWidth: 1,
    borderColor: T.borderSubtle,
  },

  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },

  statusText: {
    flexShrink: 1,
    color: T.text,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  // --- Header Search Input & Telemetry Metric Tiles ---
  searchBox: {
    marginTop: spacing.md,
    minHeight: 42,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: isDark ? 'rgba(2,6,23,0.38)' : 'rgba(15,23,42,0.04)',
    borderWidth: 1,
    borderColor: T.border,
    paddingHorizontal: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },

  searchInput: {
    flex: 1,
    minWidth: 0,
    color: T.text,
    fontSize: 14,
    fontWeight: '500',
    paddingVertical: 0,
  },

  telemetryRow: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },

  metric: {
    flexGrow: 1,
    flexBasis: 96,
    minWidth: 0,
    paddingHorizontal: spacing.sm,
    paddingVertical: 7,
    borderRadius: radius.md,
    backgroundColor: isDark ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.72)',
    borderWidth: 1,
    borderColor: T.borderSubtle,
  },

  metricValue: {
    color: T.text,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0,
    fontVariant: ['tabular-nums'],
  },

  metricLabel: {
    color: T.textMuted,
    fontSize: 10,
    fontWeight: '600',
    marginTop: 3,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  // --- Filter Pill Rail & Coverage Strip ---
  filterRail: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },

  filterPill: {
    minHeight: 34,
    paddingVertical: 8,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#FFFFFF',
    borderWidth: 1,
    borderColor: T.border,
  },

  filterPillActive: {
    backgroundColor: T.accent,
    borderColor: T.accent,
  },

  filterPillText: {
    color: T.textSub,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0,
  },

  filterPillTextActive: {
    color: '#FFFFFF',
  },

  coverageStrip: {
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.025)' : '#FFFFFF',
    borderWidth: 1,
    borderColor: T.border,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.md,
  },

  coverageBlock: {
    width: 78,
    justifyContent: 'center',
  },

  coverageBlockWide: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },

  coverageDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: T.borderSubtle,
  },

  coverageValue: {
    color: T.text,
    fontSize: 23,
    fontWeight: '700',
    letterSpacing: 0,
    fontVariant: ['tabular-nums'],
  },

  coverageLabel: {
    color: T.textMuted,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '600',
    marginTop: 3,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  coverageTitle: {
    color: T.text,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0,
  },

  coverageText: {
    color: T.textSub,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
    fontWeight: '500',
  },

  // --- Featured Lead Card & Section Headers ---
  leadCard: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
    borderWidth: 1,
    borderColor: T.border,
    shadowColor: '#000',
    shadowOpacity: isDark ? 0.18 : 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },

  leadTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },

  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radius.lg,
  },

  pillDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },

  pillText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  leadHeadline: {
    color: T.text,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '600',
    marginTop: spacing.md,
    letterSpacing: 0,
  },

  leadSummary: {
    color: T.textSub,
    fontSize: 12.5,
    lineHeight: 18,
    marginTop: spacing.sm,
    fontWeight: '500',
  },

  leadMetaRow: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: T.borderSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },

  sectionHeader: {
    marginHorizontal: spacing.md,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },

  sectionHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },

  sectionTitle: {
    color: T.text,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0,
  },

  sectionSubtitle: {
    color: T.textMuted,
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },

  sectionCount: {
    minWidth: 26,
    paddingHorizontal: 8,
    height: 22,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.06)',
    color: T.textSub,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 22,
    overflow: 'hidden',
  },

  // --- List Rows, Metadata Badges & Tag Chips ---
  row: {
    marginHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    borderBottomColor: T.borderSubtle,
    borderBottomWidth: 1,
  },

  severityRail: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
  },

  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)',
    borderWidth: 1,
    borderColor: T.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },

  rowBody: {
    flex: 1,
    minWidth: 0,
  },

  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: 4,
    flexWrap: 'wrap',
  },

  metaText: {
    color: T.textMuted,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0,
  },

  metaSeparator: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: T.borderMedium,
  },

  categoryLabel: {
    color: T.accent,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  rowTitle: {
    color: T.text,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    letterSpacing: 0,
  },

  rowSummary: {
    color: T.textMuted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
    fontWeight: '500',
  },

  rowFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
    flexWrap: 'wrap',
  },

  compactPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.lg,
  },

  compactPillText: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  tagRail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },

  tagChip: {
    maxWidth: 150,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.md,
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)',
    borderWidth: 1,
    borderColor: T.borderSubtle,
  },

  tagText: {
    color: T.textSub,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0,
  },

  // --- Guardrail Checklist & Numbered Steps ---
  guardrailList: {
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : '#FFFFFF',
    borderWidth: 1,
    borderColor: T.border,
    overflow: 'hidden',
  },

  guardrailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: T.borderSubtle,
  },

  guardrailIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.lg,
    backgroundColor: T.accentGlow,
    borderWidth: 1,
    borderColor: T.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },

  guardrailBody: {
    flex: 1,
    minWidth: 0,
  },

  guardrailTitle: {
    color: T.text,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0,
  },

  guardrailText: {
    color: T.textMuted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
    fontWeight: '500',
  },

  stepList: {
    marginTop: spacing.md,
    gap: spacing.sm,
  },

  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },

  stepBullet: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: T.accentGlow,
    borderWidth: 1,
    borderColor: T.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },

  stepBulletText: {
    color: T.accent,
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },

  stepText: {
    flex: 1,
    minWidth: 0,
    color: T.textSub,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '500',
  },

  // --- Unread Indicators, Trust Footer & Empty State ---
  trailingBlock: {
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    minHeight: 42,
    maxWidth: 76,
  },

  unreadRail: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
    backgroundColor: T.accent,
  },

  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: T.accent,
  },

  trustFooter: {
    marginHorizontal: spacing.md,
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(15,23,42,0.02)',
    borderWidth: 1,
    borderColor: T.borderSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },

  trustIcon: {
    width: 28,
    height: 28,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(16,185,129,0.12)' : 'rgba(16,185,129,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  trustBody: {
    flex: 1,
    minWidth: 0,
  },

  trustTitle: {
    color: T.textSub,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0,
    textTransform: 'uppercase',
  },

  trustText: {
    color: T.textMuted,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '500',
    marginTop: 1,
  },

  emptyCard: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.025)' : '#FFFFFF',
    borderWidth: 1,
    borderColor: T.border,
    alignItems: 'center',
  },

  emptyIconWrap: {
    width: 44,
    height: 44,
    borderRadius: radius.lg,
    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },

  emptyTitle: {
    color: T.text,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0,
    textAlign: 'center',
  },

  emptySubtitle: {
    color: T.textMuted,
    marginTop: 4,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    fontWeight: '500',
  },
});

export type SettingsEnterpriseScreenStyles = ReturnType<typeof makeSettingsEnterpriseScreenStyles>;
