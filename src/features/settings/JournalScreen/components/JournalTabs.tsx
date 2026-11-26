// =============================================================================
// FILE: src/features/settings/JournalScreen/components/JournalTabs.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a 3-button segmented tab bar (`Journal`, `Analytics`, `Review`) for
// switching between views of the personal trade-reflection journal, with a blue
// gradient highlight behind whichever tab is currently active.
// =============================================================================

import { FastPressable as Pressable } from '../../../../ui/components/FastPressable';
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { FONT_SIZE, FONT_WEIGHT } from '../../../../ui/theme/typography';

// Props for controlling the active journal section tab and dark/light styling.
interface JournalTabsProps {
  activeTab: 'Journal' | 'Analytics' | 'Review';
  setActiveTab: (tab: 'Journal' | 'Analytics' | 'Review') => void;
  isDark: boolean;
}

// Three-way segmented tab strip highlighting the selected section with a blue gradient pill.
export function JournalTabs({ activeTab, setActiveTab, isDark }: JournalTabsProps) {
  const tabs = ['Journal', 'Analytics', 'Review'] as const;

  return (
    <View style={[styles.container, { backgroundColor: isDark ? '#1E1E1E' : '#E2E8F0' }]}>
      {tabs.map((tab) => {
        const isActive = activeTab === tab;

        return (
          <Pressable 
            key={tab} 
            style={styles.tabBtn} 
            onPress={() => setActiveTab(tab)}
          >
            {/* Gradient fill displayed only behind the currently selected tab */}
            {isActive && (
              <LinearGradient
                colors={isDark ? ['#007ACC', '#005999'] : ['#007ACC', '#005999']}
                start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                style={[StyleSheet.absoluteFillObject, { borderRadius: 10 }]}
              />
            )}
            <Text style={[
              styles.tabText, 
              { color: isDark ? '#94A3B8' : '#64748B' },
              isActive && styles.tabTextActive
            ]}>
              {tab}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// Container track and individual tab pill typography styles.
const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 3,
    marginBottom: 20,
  },

  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    overflow: 'hidden',
  },

  tabText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  tabTextActive: {
    color: '#FFFFFF',
    fontWeight: FONT_WEIGHT.uiSemibold,
  }
});
