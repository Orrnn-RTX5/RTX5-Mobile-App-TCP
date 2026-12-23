// =============================================================================
// FILE: src/features/settings/JournalScreen/JournalScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// This is the top-level "Journal" screen opened from the app's sidebar menu.
// It shows the MT5-style Server Journal — a live, filterable log of terminal
// events, order executions, connection messages, and trade latencies returned
// by the broker backend (`GET /api/v2/journal`).
//
// HOW IT WORKS:
// 1. `JournalScreen` reads React Navigation focus (`useIsFocused`) and defers
//    it by one frame (`useNextFrameValue`) before passing it to the memoized
//    `JournalScreenInner`, keeping tab/drawer animations smooth.
// 2. `JournalScreenInner` draws the top header bar (hamburger menu button +
//    "Journal" title) and mounts `ServerJournalPanel` once `routeBodyReady` is
//    true (prewarmed with a 0ms delay so the first reveal from the sidebar is
//    already populated).
// 3. It computes `sessionScope` from the active broker login so switching
//    accounts or logging out automatically clears and reloads the server logs.
//
// NOTE ON SERVER JOURNAL VS. LOCAL TRADE JOURNAL:
// This folder also contains unused/companion local trade-journaling pieces
// (`AnalyticsTab`, `ReviewTab`, `AddTradeModal`, `TradeDetailDrawer`,
// `liveJournal.ts`) designed for personal trade reflection. Right now, the
// active screen rendered here is strictly the MT5-style `ServerJournalPanel`.
//
// WORDS USED:
// - MT5-style server journal: a chronological table of server/terminal system
//   events (logins, order fills, errors, ping/latency) like MetaTrader 5's
//   Journal tab.
// - Session scope: a key uniquely identifying the logged-in broker + account.
// - Retained route: a screen kept mounted off-screen in the sidebar host so
//   re-opening it is instant; `useActiveOrDeferredThemeMode` delays re-theming
//   while hidden so theme switches stay fast on the visible screen.
// =============================================================================

import { AppMenuIcon } from '../../../ui/components/AppMenuIcon';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useMemo } from 'react';
import { Platform, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { IosSettingsStackBackButton } from '../../../ui/components/IosSettingsStackBackButton';
import { Screen } from '../../../ui/components/Screen';
import { useRetainedRouteContentReady } from '../../../ui/components/DeferredRouteMount';
import { useUIState } from '../../../state/uiState';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../../ui/components/sidebarDrawerController';
import { useTheme } from '../../../ui/theme/useTheme';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../../ui/theme/typography';
import { useActiveOrDeferredThemeMode, useIsDarkTheme } from '../../../state/themeMode';
import { useActiveBrokerQuerySession } from '../../../query/authenticatedQueryScope';
import { buildJournalSessionScopeKey } from '../../../state/journalSessionScope';
import { makeJournalStyles } from './styles';
import { useNextFrameValue } from '../../../hooks/useNextFrameValue';
import { useDeferredActiveFlag } from '../../../hooks/useDeferredActiveFlag';
import { useTranslation } from '../../../i18n/useTranslation';
import { ServerJournalPanel } from './serverJournal/ServerJournalPanel';

// Mount the retained Journal body before it is selected so the first sidebar
// reveal is complete. Live queries and journal requests remain focus-only.
const JOURNAL_BODY_PREWARM_DELAY_MS = 0;

/**
 * MT5-style server journal: authenticated GET /api/v2/journal for the active
 * broker account. All visible journal rows come from the server response.
 */
export const JournalScreenInner = React.memo(function JournalScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused, JOURNAL_BODY_PREWARM_DELAY_MS,
  );

  const T = useTheme();
  const isDark = useIsDarkTheme();
  const panelThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 640);
  const panelIsDark = isScreenFocused ? isDark : panelThemeMode === 'dark';
  const { t } = useTranslation();
  const styles = useMemo(() => makeJournalStyles(T), [T]);
  const insets = useSafeAreaInsets();
  const routeParams = useLocalSearchParams<{ from?: string }>();
  const showIosSettingsBack = (Platform.OS === 'ios' || Platform.OS === 'android') && routeParams.from === 'settings';
  const hideActionSheet = useUIState((state) => state.hideActionSheet);

  // Session scope: changes on login/logout, account or broker/server switch only.
  const querySession = useActiveBrokerQuerySession();
  const sessionScope = useMemo(() => buildJournalSessionScopeKey(querySession), [querySession]);

  /**
   * Opens the sidebar navigation drawer.
   */
  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  return (
    <Screen noBottomInset style={styles.screen}>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 6,
            paddingLeft: 12 + insets.left,
            paddingRight: 12 + insets.right,
          },
        ]}
      >
        {showIosSettingsBack ? (
          <IosSettingsStackBackButton
            color={T.text}
            latencyLabel="journal.iosBack"
            style={styles.backButton}
          />
        ) : (
          <Pressable
            onPress={handleOpenMenu}
            activateOnTouchStart={Platform.OS !== 'ios'}
            hitSlop={15}
            style={styles.backButton}
            latencyLabel="journal.menu"
            accessibilityRole="button"
            accessibilityLabel={t('Open menu')}
          >
            <AppMenuIcon color={T.text} />
          </Pressable>
        )}
        <View style={styles.headerTitleWrap}>
          <Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome} style={styles.headerTitle}>{t('Journal')}</Text>
          <Text maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome} style={styles.headerSub}>{t('Terminal logs and connection events')}</Text>
        </View>
      </View>

      {routeBodyReady ? (
        <ServerJournalPanel
          isScreenFocused={isScreenFocused}
          isAuthenticated={querySession !== null}
          sessionScope={sessionScope}
          isDark={panelIsDark}
          t={t}
          bottomInset={insets.bottom}
        />
      ) : <View style={styles.container} />}
    </Screen>
  );
});

// Route wrapper that lets the native push transition settle before kicking off
// live server-journal polling (header, toolbar, and cached logs paint on Frame 0).
const JOURNAL_FOCUS_TRANSITION_DELAY_MS = 260;

export function JournalScreen() {
  const isScreenFocused = useIsFocused();
  const transitionReady = useDeferredActiveFlag(
    isScreenFocused,
    Platform.OS === 'ios' || Platform.OS === 'android' ? JOURNAL_FOCUS_TRANSITION_DELAY_MS : 0,
  );
  const deferredScreenFocused = useNextFrameValue(transitionReady);
  return <JournalScreenInner isScreenFocused={deferredScreenFocused} />;
}
