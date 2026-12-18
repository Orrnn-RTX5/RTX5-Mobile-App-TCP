// =============================================================================
// FILE: src/features/settings/JournalScreen/components/ReviewTab.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the "Trading Review Desk" tab for the personal trade journal. It
// helps a trader step back at the end of a Week, Month, or Quarter to review
// their discipline, inspect their best and worst trades, write structured
// reflection notes, and check a next-session rule checklist.
//
// HOW IT WORKS:
// 1. Filters `trades` to closed trades and computes total net P&L, average
//    discipline score, count of rule breaks, plan adherence percentage, best
//    winning trade, and worst losing trade.
// 2. Displays a period switcher (`Week` / `Month` / `Quarter`), summary score
//    tiles, "Trades To Review" insight rows, and four guided text inputs
//    (`REVIEW_PROMPTS`: Overall Performance, Best Setup, Primary Mistake, Next
//    Rules).
// 3. Tapping "Save Reflection" stamps a local `savedAt` timestamp in component
//    state (currently kept in local React state rather than persisted to disk).
//
// WORDS USED:
// - Plan Adherence: percentage of closed trades where the trader followed their
//   trading plan and did not break a rule.
// - Discipline Score: a self-rated score (typically 1–10) measuring how calmly
//   and consistently the trader executed their rules, regardless of win/loss.
// - Red-folder news: high-impact economic announcements (like CPI or NFP) that
//   cause sudden price spikes and whipsaws.
// =============================================================================

import { GDark, GLight } from '../../../../ui/theme/glass';
import { FastPressable as Pressable } from '../../../../ui/components/FastPressable';
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, TextInput, KeyboardAvoidingView, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { fmt } from '../../../../utils/format';
import type { TradeJournalEntry } from '../types';
import { FONT_SIZE, FONT_WEIGHT } from '../../../../ui/theme/typography';

// Props, form field identifiers, and selectable review horizons.
type ReviewTabProps = {
  isDark: boolean;
  trades: TradeJournalEntry[];
};

type ReviewField = 'performance' | 'bestSetup' | 'mistake' | 'nextRules';

type ReviewPeriod = 'Week' | 'Month' | 'Quarter';

// Guided reflection prompts displayed as multiline note cards inside the review form.
const REVIEW_PROMPTS: Array<{
  key: ReviewField;
  title: string;
  placeholder: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  {
    key: 'performance',
    title: 'Overall Performance',
    placeholder: 'What did the numbers say, and where did execution drift?',
    icon: 'pulse-outline',
  },
  {
    key: 'bestSetup',
    title: 'Best Setup',
    placeholder: 'Which setup was cleanest, repeatable, and worth scaling?',
    icon: 'sparkles-outline',
  },
  {
    key: 'mistake',
    title: 'Primary Mistake',
    placeholder: 'What mistake cost the most money, focus, or discipline?',
    icon: 'warning-outline',
  },
  {
    key: 'nextRules',
    title: 'Next Rules',
    placeholder: 'Write 3 rules that must be followed in the next period.',
    icon: 'list-circle-outline',
  },
];

// Renders the periodic review dashboard: period switcher, summary scores,
// best/worst trade highlights, guided reflection prompts, and checklist.
export function ReviewTab({ isDark, trades }: ReviewTabProps) {
  // Memoize palette and stylesheet for the active dark/light mode.
  const colors = useMemo(() => makePalette(isDark), [isDark]);
  const styles = useMemo(() => makeStyles(colors), [colors]);

  // Local state for the chosen review horizon, save timestamp, and reflection text fields.
  const [period, setPeriod] = useState<ReviewPeriod>('Week');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<ReviewField, string>>({
    performance: '',
    bestSetup: '',
    mistake: '',
    nextRules: '',
  });

  // Review cards are derived from the current journal entries so the screen
  // stays useful as the user adds or edits trades.
  const review = useMemo(() => {
    const closedTrades = trades.filter((trade) => trade.result && trade.result !== 'Open');
    const totalTrades = closedTrades.length;
    const totalPnl = closedTrades.reduce((sum, trade) => sum + (trade.pnlMoney ?? 0), 0);
    const avgDiscipline = closedTrades.reduce((sum, trade) => sum + (trade.disciplineScore ?? 0), 0) / (totalTrades || 1);
    const ruleBreaks = closedTrades.filter((trade) => trade.brokeRule || trade.followedPlan === 'No').length;
    const planAdherence = totalTrades ? Math.round(((totalTrades - ruleBreaks) / totalTrades) * 100) : 0;
    const bestTrade = [...closedTrades].sort((a, b) => (b.pnlMoney ?? 0) - (a.pnlMoney ?? 0))[0];
    const worstTrade = [...closedTrades].sort((a, b) => (a.pnlMoney ?? 0) - (b.pnlMoney ?? 0))[0];

    return {
      totalTrades,
      totalPnl,
      avgDiscipline,
      ruleBreaks,
      planAdherence,
      bestTrade,
      worstTrade,
    };
  }, [trades]);

  // Updates a single reflection prompt answer while keeping the other fields intact.
  const updateNote = (key: ReviewField, value: string) => {
    setNotes((current) => ({ ...current, [key]: value }));
  };

  // Renders one highlighted trade row (best winner or worst loser) with its takeaway lesson and P&L.
  const renderTradeInsight = (
    label: string,
    trade: TradeJournalEntry | undefined,
    tone: 'positive' | 'negative',
    icon: keyof typeof Ionicons.glyphMap,
  ) => {
    const pnl = trade?.pnlMoney ?? 0;

    return (
      <View style={styles.tradeInsight}>
        <View style={[styles.tradeInsightIcon, tone === 'positive' ? styles.positiveIcon : styles.negativeIcon]}>
          <Ionicons name={icon} size={17} color={colors[tone]} />
        </View>
        <View style={styles.tradeInsightBody}>
          <Text style={styles.tradeInsightLabel}>{label}</Text>
          <Text style={styles.tradeInsightTitle} numberOfLines={1}>
            {trade ? `${trade.symbol} - ${trade.strategy ?? 'Custom'}` : 'No trade recorded'}
          </Text>
          <Text style={styles.tradeInsightText} numberOfLines={2}>
            {trade?.mainLesson || 'Log closed trades to generate review context.'}
          </Text>
        </View>
        <Text style={[styles.tradeInsightPnl, { color: colors[tone] }]}>{fmt.pnlPrecise(pnl)}</Text>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      enabled={Platform.OS === 'ios'}
    >
      <View style={styles.container}>
      {/* Top heading and Week / Month / Quarter period switcher */}
      <View style={styles.headerBlock}>
        <View>
          <Text style={styles.eyebrow}>Review</Text>
          <Text style={styles.title}>Trading Review Desk</Text>
        </View>
        <View style={styles.periodTabs}>
          {(['Week', 'Month', 'Quarter'] as const).map((item) => {
            const active = period === item;

            return (
              <Pressable
                key={item}
                style={[styles.periodTab, active && styles.periodTabActive]}
                onPress={() => setPeriod(item)}
                unstable_pressDelay={0}
              >
                <Text style={[styles.periodText, active && styles.periodTextActive]}>{item}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Period net P&L card with Plan Adherence, Discipline, and Rule Breaks tiles */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryTop}>
          <View>
            <Text style={styles.summaryLabel}>{period} Summary</Text>
            <Text style={[styles.summaryValue, review.totalPnl >= 0 ? styles.textPositive : styles.textNegative]}>
              {fmt.pnlPrecise(review.totalPnl)}
            </Text>
          </View>
          <View style={styles.summaryBadge}>
            <Ionicons name="journal-outline" size={17} color={colors.accent} />
            <Text style={styles.summaryBadgeText}>{review.totalTrades} trades</Text>
          </View>
        </View>

        <View style={styles.scoreGrid}>
          <View style={styles.scoreTile}>
            <Text style={styles.scoreLabel}>Plan Adherence</Text>
            <Text style={styles.scoreValue}>{review.planAdherence}%</Text>
          </View>
          <View style={styles.scoreTile}>
            <Text style={styles.scoreLabel}>Discipline</Text>
            <Text style={styles.scoreValue}>{review.avgDiscipline.toFixed(1)}</Text>
          </View>
          <View style={styles.scoreTile}>
            <Text style={styles.scoreLabel}>Rule Breaks</Text>
            <Text style={[styles.scoreValue, review.ruleBreaks > 0 ? styles.textWarning : styles.textPositive]}>
              {review.ruleBreaks}
            </Text>
          </View>
        </View>
      </View>

      {/* Highlighted best and worst closed trades for quick post-session study */}
      <View style={styles.insightCard}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>Trades To Review</Text>
          <Ionicons name="search-outline" size={18} color={colors.muted} />
        </View>
        {renderTradeInsight('Best execution', review.bestTrade, 'positive', 'arrow-up-circle-outline')}
        {renderTradeInsight('Needs review', review.worstTrade, 'negative', 'arrow-down-circle-outline')}
      </View>

      {/* Guided reflection form, next-session rule checklist, and local Save button */}
      <View style={styles.formCard}>
        <View style={styles.cardHeader}>
          <View>
            <Text style={styles.cardTitle}>Reflection Notes</Text>
            <Text style={styles.cardSubtitle}>Keep the review short, specific, and tradeable.</Text>
          </View>
          <Ionicons name="create-outline" size={18} color={colors.accent} />
        </View>

        {REVIEW_PROMPTS.map((prompt) => (
          <View key={prompt.key} style={styles.promptBlock}>
            <View style={styles.promptHeader}>
              <View style={styles.promptIcon}>
                <Ionicons name={prompt.icon} size={16} color={colors.accent} />
              </View>
              <Text style={styles.promptTitle}>{prompt.title}</Text>
            </View>
            <TextInput
              style={[styles.input, { outlineStyle: 'none' } as any]}
              multiline
              value={notes[prompt.key]}
              onChangeText={(value) => updateNote(prompt.key, value)}
              placeholder={prompt.placeholder}
              placeholderTextColor={colors.muted}
              textAlignVertical="top"
            />
          </View>
        ))}

        {/* Static discipline reminders for the trader's next market session */}
        <View style={styles.actionPlan}>
          <Text style={styles.actionTitle}>Next Session Checklist</Text>
          {[
            'Define invalidation before entry',
            'Avoid red-folder news impulse trades',
            'Stop after two rule breaks',
          ].map((item) => (
            <View key={item} style={styles.checkRow}>
              <Ionicons name="checkmark-circle-outline" size={17} color={colors.positive} />
              <Text style={styles.checkText}>{item}</Text>
            </View>
          ))}
        </View>

        <Pressable
          style={({ pressed }) => [styles.saveBtn, pressed && styles.saveBtnPressed]}
          onPress={() => setSavedAt(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))}
          unstable_pressDelay={0}
        >
          <Ionicons name="save-outline" size={18} color="#FFFFFF" />
          <Text style={styles.saveBtnText}>Save Reflection</Text>
        </Pressable>
        {savedAt && <Text style={styles.savedText}>Last saved at {savedAt}</Text>}
      </View>
      </View>
    </KeyboardAvoidingView>
  );
}

// Builds the Light or Dark color tokens used by ReviewTab cards and inputs.
function makePalette(isDark: boolean) {
  return {
    card: isDark ? '#1E1E1E' : '#FFFFFF',
    panel: isDark ? 'rgba(255,255,255,0.045)' : '#F8FAFC',
    border: isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)',
    text: isDark ? '#F8FAFC' : '#0F172A',
    subText: isDark ? '#94A3B8' : '#64748B',
    muted: isDark ? '#64748B' : '#94A3B8',
    accent: '#2563EB',
    positive: (isDark ? GDark : GLight).trading.profit,
    negative: '#EF4444',
    warning: '#F59E0B',
  };
}

// Creates the React Native StyleSheet for ReviewTab from the active palette.
function makeStyles(colors: ReturnType<typeof makePalette>) {
  return StyleSheet.create({
    // --- Page Container, Header & Period Tabs ---
    container: {
      paddingBottom: 40,
    },

    headerBlock: {
      marginBottom: 14,
      gap: 12,
    },

    eyebrow: {
      color: colors.accent,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },

    title: {
      color: colors.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
      marginTop: 2,
    },

    periodTabs: {
      flexDirection: 'row',
      padding: 3,
      borderRadius: 8,
      backgroundColor: colors.panel,
      borderWidth: 1,
      borderColor: colors.border,
    },

    periodTab: {
      flex: 1,
      minHeight: 34,
      borderRadius: 7,
      alignItems: 'center',
      justifyContent: 'center',
    },

    periodTabActive: {
      backgroundColor: colors.accent,
    },

    periodText: {
      color: colors.subText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    periodTextActive: {
      color: '#FFFFFF',
    },

    // --- Period Summary & Discipline Score Tiles ---
    summaryCard: {
      borderRadius: 8,
      padding: 14,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 12,
    },

    summaryTop: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 14,
    },

    summaryLabel: {
      color: colors.subText,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },

    summaryValue: {
      fontSize: FONT_SIZE.displaySm,
      fontWeight: FONT_WEIGHT.semibold,
      marginTop: 4,
      fontVariant: ['tabular-nums'],
    },

    summaryBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 9,
      paddingVertical: 7,
      borderRadius: 8,
      backgroundColor: colors.panel,
    },

    summaryBadgeText: {
      color: colors.subText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    scoreGrid: {
      flexDirection: 'row',
      gap: 8,
    },

    scoreTile: {
      flex: 1,
      minHeight: 68,
      borderRadius: 8,
      padding: 10,
      backgroundColor: colors.panel,
      borderWidth: 1,
      borderColor: colors.border,
    },

    scoreLabel: {
      color: colors.muted,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },

    scoreValue: {
      color: colors.text,
      fontSize: FONT_SIZE.title,
      fontWeight: FONT_WEIGHT.semibold,
      marginTop: 8,
      fontVariant: ['tabular-nums'],
    },

    // --- Highlighted Trades Card ---
    insightCard: {
      borderRadius: 8,
      padding: 14,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 12,
    },

    formCard: {
      borderRadius: 8,
      padding: 14,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
    },

    cardHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 14,
    },

    cardTitle: {
      color: colors.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    cardSubtitle: {
      color: colors.subText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.regular,
      marginTop: 3,
    },

    tradeInsight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 11,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },

    tradeInsightIcon: {
      width: 34,
      height: 34,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },

    positiveIcon: {
      backgroundColor: `${colors.positive}1F`,
    },

    negativeIcon: {
      backgroundColor: 'rgba(239,68,68,0.12)',
    },

    tradeInsightBody: {
      flex: 1,
      minWidth: 0,
    },

    tradeInsightLabel: {
      color: colors.muted,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      textTransform: 'uppercase',
    },

    tradeInsightTitle: {
      color: colors.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      marginTop: 2,
    },

    tradeInsightText: {
      color: colors.subText,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.medium,
      marginTop: 2,
    },

    tradeInsightPnl: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: ['tabular-nums'],
    },

    // --- Reflection Prompts, Checklist & Save Button ---
    promptBlock: {
      marginBottom: 14,
    },

    promptHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 8,
    },

    promptIcon: {
      width: 28,
      height: 28,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.panel,
    },

    promptTitle: {
      color: colors.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    input: {
      minHeight: 82,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: colors.panel,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.regular,
    },

    actionPlan: {
      borderRadius: 8,
      padding: 12,
      backgroundColor: colors.panel,
      borderWidth: 1,
      borderColor: colors.border,
      marginTop: 2,
      marginBottom: 14,
    },

    actionTitle: {
      color: colors.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
      marginBottom: 10,
    },

    checkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 8,
    },

    checkText: {
      flex: 1,
      color: colors.subText,
      fontSize: FONT_SIZE.sm,
      lineHeight: 16,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    saveBtn: {
      minHeight: 48,
      borderRadius: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: colors.accent,
    },

    saveBtnPressed: {
      opacity: 0.85,
    },

    saveBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.semibold,
    },

    savedText: {
      color: colors.subText,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      textAlign: 'center',
      marginTop: 10,
    },

    textPositive: {
      color: colors.positive,
    },

    textNegative: {
      color: colors.negative,
    },

    textWarning: {
      color: colors.warning,
    },
  });
}
