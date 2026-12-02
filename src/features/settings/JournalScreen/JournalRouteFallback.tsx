// =============================================================================
// FILE: src/features/settings/JournalScreen/JournalRouteFallback.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a lightweight placeholder shell for the Journal screen while the real
// `JournalScreen` bundle is still being lazy-loaded on demand.
//
// HOW IT WORKS:
// Shows the same header bar (menu icon, "Journal" title, and a "Ready" status
// pill) plus a simple "Session Summary" card styled with the active theme so
// the screen looks stable instead of flashing blank while `deferredRoute.ts`
// loads the full Journal screen.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppMenuIcon } from '../../../ui/components/AppMenuIcon';
import { Screen } from '../../../ui/components/Screen';
import { useTheme } from '../../../ui/theme/useTheme';
import { makeJournalStyles } from './styles';

// Static placeholder screen displayed for a brief moment while the full Journal bundle loads.
export function JournalRouteFallback() {
  const T = useTheme();
  const styles = useMemo(() => makeJournalStyles(T), [T]);
  const insets = useSafeAreaInsets();
  const actionColor = T.trading.buy.primary;

  return (
    <Screen style={styles.screen}>
      {/* Matching top header shell so navigation transitions do not jump visually */}
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <View style={styles.backButton}>
          <AppMenuIcon color={T.text} />
        </View>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>Journal</Text>
          <Text style={styles.headerSub}>Today activity log</Text>
        </View>
        <View style={styles.statusPill}>
          <View style={[styles.statusDot, styles.statusDotMuted]} />
          <Text style={styles.statusPillText}>Ready</Text>
        </View>
      </View>

      {/* Minimal session summary placeholder card */}
      <View style={[styles.content, { paddingBottom: insets.bottom + 20 }]}>
        <View style={styles.summaryCard}>
          <View style={styles.summaryHeader}>
            <View>
              <Text style={styles.summaryTitle}>Session Summary</Text>
              <Text style={styles.summarySub}>Recent activity</Text>
            </View>
            <View style={styles.summaryStatus}>
              <Ionicons name="flash-outline" size={14} color={actionColor} />
              <Text style={styles.summaryStatusText}>Fast</Text>
            </View>
          </View>
        </View>
      </View>
    </Screen>
  );
}
