// =============================================================================
// FILE: src/features/settings/JournalScreen/components/AddTradeModal.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays a two-step slide-up modal sheet ("Log New Trade") where a trader can
// manually record a personal trade entry for the local trade-reflection journal.
//
// HOW IT WORKS:
// Uses local `step` state to switch between two form screens:
// - Step 1 ("Trade Execution"): symbol (e.g. XAUUSD), Buy/Sell direction, lot
//   size, entry price, and stop loss.
// - Step 2 ("Setup & Psychology"): strategy/setup, written entry reason, and
//   emotional state during the trade (Calm, FOMO, Fear, etc.).
// Currently this is a lightweight UI scaffold whose "Save Trade" button closes
// the sheet via `onClose` (inputs are not yet wired to persist into a store).
//
// WORDS USED:
// - Lot size: standardized trade volume unit (for example, 1.0 standard lot in
//   Forex represents 100,000 units of the base currency).
// - Stop Loss (SL): a preset price where a losing trade automatically closes to
//   cap maximum loss.
// - FOMO: "Fear Of Missing Out" — chasing a moving market impulsively instead
//   of waiting for a planned setup.
// =============================================================================

import { FastPressable as Pressable } from '../../../../ui/components/FastPressable';
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FONT_SIZE, FONT_WEIGHT } from '../../../../ui/theme/typography';

// Props controlling close behavior and theme colors for the manual trade logging sheet.
type AddTradeModalProps = {
  onClose: () => void;
  isDark: boolean;
  actionColor: string;
};

// Slide-up two-step drawer for manually logging a trade's execution details and trader notes.
export function AddTradeModal({ onClose, isDark, actionColor }: AddTradeModalProps) {
  const cardBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const borderColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
  const textColor = isDark ? '#F8FAFC' : '#0F172A';
  const subText = isDark ? '#64748B' : '#94A3B8';
  const inputBg = isDark ? 'rgba(255,255,255,0.03)' : '#F8FAFC';

  // Tracks which wizard step is visible (1 = execution prices, 2 = strategy & psychology).
  const [step, setStep] = useState(1);

  return (
    <View style={styles.overlay}>
      <View style={[styles.drawer, { backgroundColor: isDark ? '#121212' : '#F8FAFC' }]}>
        {/* Sheet header with title and close button */}
        <View style={styles.header}>
          <Text style={[styles.title, { color: textColor }]}>Log New Trade</Text>
          <Pressable onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={24} color={textColor} />
          </Pressable>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'} contentContainerStyle={styles.scrollContent}>
          {/* Step 1: Instrument symbol, Buy/Sell side, lot volume, entry price, and stop loss */}
          {step === 1 && (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
              <Text style={[styles.sectionTitle, { color: textColor }]}>Step 1: Trade Execution</Text>
              
              <View style={styles.formGroup}>
                <Text style={[styles.label, { color: subText }]}>Symbol</Text>
                <TextInput style={[styles.input, { backgroundColor: inputBg, borderColor, color: textColor }]} placeholder="e.g. XAUUSD" placeholderTextColor={subText} />
              </View>
              
              <View style={styles.row}>
                <View style={[styles.formGroup, { flex: 1, marginRight: 8 }]}>
                  <Text style={[styles.label, { color: subText }]}>Direction</Text>
                  <View style={[styles.input, { backgroundColor: inputBg, borderColor, justifyContent: 'center' }]}>
                    <Text style={{ color: subText }}>Buy / Sell</Text>
                  </View>
                </View>
                <View style={[styles.formGroup, { flex: 1, marginLeft: 8 }]}>
                  <Text style={[styles.label, { color: subText }]}>Lot Size</Text>
                  <TextInput style={[styles.input, { backgroundColor: inputBg, borderColor, color: textColor }]} placeholder="1.0" placeholderTextColor={subText} keyboardType="numeric" />
                </View>
              </View>

              <View style={styles.row}>
                <View style={[styles.formGroup, { flex: 1, marginRight: 8 }]}>
                  <Text style={[styles.label, { color: subText }]}>Entry Price</Text>
                  <TextInput style={[styles.input, { backgroundColor: inputBg, borderColor, color: textColor }]} placeholder="0.00" placeholderTextColor={subText} keyboardType="numeric" />
                </View>
                <View style={[styles.formGroup, { flex: 1, marginLeft: 8 }]}>
                  <Text style={[styles.label, { color: subText }]}>Stop Loss</Text>
                  <TextInput style={[styles.input, { backgroundColor: inputBg, borderColor, color: textColor }]} placeholder="0.00" placeholderTextColor={subText} keyboardType="numeric" />
                </View>
              </View>

              <Pressable style={[styles.saveBtn, { backgroundColor: actionColor }]} onPress={() => setStep(2)}>
                <Text style={styles.saveBtnText}>Next: Setup & Psychology</Text>
              </Pressable>
            </View>
          )}

          {/* Step 2: Strategy setup, written entry reasoning, emotional state, and Back/Save buttons */}
          {step === 2 && (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
              <Text style={[styles.sectionTitle, { color: textColor }]}>Step 2: Setup & Psychology</Text>

              <View style={styles.formGroup}>
                <Text style={[styles.label, { color: subText }]}>Strategy / Setup</Text>
                <View style={[styles.input, { backgroundColor: inputBg, borderColor, justifyContent: 'center' }]}>
                  <Text style={{ color: subText }}>Select Strategy...</Text>
                </View>
              </View>

              <View style={styles.formGroup}>
                <Text style={[styles.label, { color: subText }]}>Entry Reason</Text>
                <TextInput style={[styles.input, { backgroundColor: inputBg, borderColor, color: textColor, minHeight: 80, textAlignVertical: 'top' }]} multiline placeholder="Why did you take this trade?" placeholderTextColor={subText} />
              </View>

              <View style={styles.formGroup}>
                <Text style={[styles.label, { color: subText }]}>Emotions During Trade</Text>
                <View style={[styles.input, { backgroundColor: inputBg, borderColor, justifyContent: 'center' }]}>
                  <Text style={{ color: subText }}>Calm, FOMO, Fear, etc.</Text>
                </View>
              </View>

              <View style={styles.row}>
                <Pressable style={[styles.saveBtn, { backgroundColor: isDark ? '#1E1E1E' : '#E2E8F0', flex: 1, marginRight: 8 }]} onPress={() => setStep(1)}>
                  <Text style={[styles.saveBtnText, { color: textColor }]}>Back</Text>
                </Pressable>
                <Pressable style={[styles.saveBtn, { backgroundColor: actionColor, flex: 2, marginLeft: 8 }]} onPress={onClose}>
                  <Text style={styles.saveBtnText}>Save Trade</Text>
                </Pressable>
              </View>
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

// Sheet overlay, form cards, input boxes, and primary button layout styles.
const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.6)',
    zIndex: 200,
    justifyContent: 'flex-end',
  },

  drawer: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: '90%',
  },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },

  title: { fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.medium },
  closeBtn: { padding: 4 },
  scrollContent: { padding: 16, paddingBottom: 40 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
  },

  sectionTitle: { fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, marginBottom: 16 },
  formGroup: { marginBottom: 16 },
  row: { flexDirection: 'row' },
  label: { fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: FONT_SIZE.base,
  },

  saveBtn: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },

  saveBtnText: { color: '#FFFFFF', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.semibold },
});
