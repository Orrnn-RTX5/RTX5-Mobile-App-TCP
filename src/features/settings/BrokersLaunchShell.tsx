// =============================================================================
// FILE: src/features/settings/BrokersLaunchShell.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a lightweight, fast-to-paint preview of the Brokers directory screen.
// It shows the header, a static "Find broker" search box, an optional warning
// banner if the directory only returned broker names without server settings,
// and up to the first 8 validated brokers from the cached directory.
//
// WHY IT EXISTS:
// BrokersLaunchHost displays this shell for a split second while the full
// interactive BrokersScreen (with live search, virtualized list, and health
// polling) finishes mounting, so opening Brokers from Accounts feels instant.
//
// WORDS USED:
// - Launch shell: A simplified visual stand-in rendered on the first frame.
// - Identity-only directory: A state where the server listed broker names, but
//   their connection URLs are not yet configured so rows show a lock icon.
// - Style cache: A Map storing generated StyleSheets by theme and top safe-area
//   inset so re-opening the shell avoids rebuilding styles.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useMemo } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../i18n/useTranslation';
import { useBrokerDirectory } from '../../query/broker';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { GDark, GLight } from '../../ui/theme/glass';
import { useTheme, type ThemeColors } from '../../ui/theme/useTheme';
import {
  buildBrokerDirectoryRows,
  buildBrokerDomainLogoUrl,
  formatBrokerInitials,
  sortBrokerDirectoryRows,
  type BrokerDirectoryRow,
} from './BrokersScreen/brokerDirectoryRows';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Props accepted by the lightweight Brokers preview frame.
type BrokersLaunchShellProps = Readonly<{
  onBack: () => void;
  onSelectBroker?: (broker: BrokerDirectoryRow) => void;
  backLatencyLabel?: string;
  dataActive?: boolean;
}>;

/**
 * Ready Brokers first frame kept mounted for the Accounts "+" action.
 * Backend-managed logos bypass stale native bytes when the backend replaces an
 * image at the same URL.
 */
export const BrokersLaunchShell = memo(function BrokersLaunchShell({
  onBack,
  onSelectBroker,
  backLatencyLabel = 'brokers.launch.back',
  dataActive = true,
}: BrokersLaunchShellProps) {
  // Read theme, localization, safe-area inset, and cached broker directory data.
  const T = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const isDark = useIsDarkTheme();
  const { data: brokerDirectory } = useBrokerDirectory(dataActive);

  // Pull cached StyleSheet matching the active theme and top status-bar height.
  const styles = useMemo(
    () => makeStyles(T, isDark, insets.top),
    [T, insets.top, isDark],
  );

  // Build and sort at most 8 validated broker rows to display on the first frame.
  const previewRows = useMemo(() => {
    const liveRows = sortBrokerDirectoryRows(
      buildBrokerDirectoryRows(brokerDirectory?.entries),
    );

    // A launch shell may render only directory-validated identities. Showing
    // invented broker rows while discovery is loading would be a UI fallback
    // that users could mistake for a live universal directory.
    return liveRows.slice(0, 8);
  }, [brokerDirectory?.entries]);

  const isIdentityOnlyDirectory = brokerDirectory?.mode === 'identity_only';

  return (
    <View style={styles.root} testID="brokers-launch-shell">
      {/* Top navigation header with immediate Back button and "Brokers" title */}
      <View style={styles.header}>
        <FastPressable
          style={styles.iconButton}
          hitSlop={15}
          onPress={onBack}
          activateOnPressIn
          activateOnTouchStart
          latencyLabel={backLatencyLabel}
          latencyBudgetMs={50}
          unstable_pressDelay={0}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={26} color={T.text} />
        </FastPressable>

        <Text style={styles.headerTitle}>{t('Brokers')}</Text>
        <View style={styles.iconButton} pointerEvents="none" />
      </View>

      {/* Non-interactive visual match for the broker search box while the full screen loads */}
      <View style={styles.searchRow} pointerEvents="none">
        <Ionicons name="search-outline" size={20} color={T.textMuted} />
        <Text style={styles.searchPlaceholder}>{t('Find broker')}</Text>
      </View>

      {/* Warning banner shown when the server returned broker names without connection URLs */}
      {isIdentityOnlyDirectory && (
        <View style={styles.contractWarning} pointerEvents="none" accessibilityRole="alert">
          <Ionicons name="warning-outline" size={18} color="#F59E0B" />
          <Text style={styles.contractWarningText}>
            {t('Broker identities are visible, but connection configuration is pending.')}
          </Text>
        </View>
      )}

      {/* Preview list of up to 8 validated brokers (selectable rows can be tapped right away) */}
      <View style={styles.list} pointerEvents={onSelectBroker ? 'auto' : 'none'}>
        {previewRows.map((row) => {
          const logoUri = row.selectable
            ? row.logoUrl || buildBrokerDomainLogoUrl(row.domain)
            : '';

          // Shared row visuals: broker logo/initials badge, name/status copy, and chevron or lock icon.
          const rowContent = (
            <>
              <View style={[styles.avatar, logoUri ? styles.avatarLogoTransparent : null]}>
                {logoUri ? (
                  <Image
                    key={logoUri}
                    source={{ uri: logoUri }}
                    style={styles.avatarImage}
                    resizeMode="contain"
                    fadeDuration={0}
                  />
                ) : (
                  <Text style={styles.avatarFallbackText}>{formatBrokerInitials(row.name)}</Text>
                )}
              </View>
              <View style={styles.brokerCopy}>
                <Text style={styles.brokerName} numberOfLines={1}>{row.name}</Text>
                {!row.selectable && (
                  <Text style={styles.pendingConfigurationText} numberOfLines={2}>
                    {t('Connection configuration pending')}
                  </Text>
                )}
              </View>
              <View style={styles.chevronSpace}>
                <Ionicons
                  name={row.selectable ? 'chevron-forward' : 'lock-closed'}
                  size={20}
                  color={row.selectable ? T.textSub : '#F59E0B'}
                />
              </View>
            </>
          );

          // Render as an interactive button when the broker is configured and a selection handler is supplied.
          if (onSelectBroker && row.selectable) {
            return (
              <FastPressable
                key={`${row.brokerId}|${row.serverUrl ?? ''}`}
                style={styles.brokerRow}
                onPress={() => {
                  if (!row.selectable) return;
                  onSelectBroker(row);
                }}
                activateOnPressIn
                latencyLabel={`brokers.launch.row.${row.brokerId}`}
                latencyBudgetMs={50}
                unstable_pressDelay={0}
                accessibilityRole="button"
                accessibilityLabel={row.name}
              >
                {rowContent}
              </FastPressable>
            );
          }

          // Otherwise render as a non-interactive preview card (dimmed when configuration is pending).
          return (
            <View
              key={`${row.brokerId}|${row.serverUrl ?? ''}`}
              style={[styles.brokerRow, !row.selectable && styles.brokerRowDisabled]}
              pointerEvents="none"
              accessible
              accessibilityLabel={!row.selectable
                ? `${row.name}. ${t('Connection configuration pending')}`
                : row.name}
              accessibilityState={{ disabled: !row.selectable }}
            >
              {rowContent}
            </View>
          );
        })}
      </View>
    </View>
  );
});

// Cache of built StyleSheets keyed by "<light|dark>:<safeTop>" for instant re-opening.
const BROKERS_LAUNCH_STYLES_CACHE = new Map<string, ReturnType<typeof buildBrokersLaunchStyles>>();
const MAX_BROKERS_LAUNCH_STYLES_CACHE = 4;

// Returns cached light/dark styles for the standard themes to keep opening instant.
function makeStyles(T: ThemeColors, isDark: boolean, safeTop: number) {
  if ((isDark && T === GDark) || (!isDark && T === GLight)) {
    const key = `${isDark ? 'dark' : 'light'}:${safeTop}`;
    const cached = BROKERS_LAUNCH_STYLES_CACHE.get(key);
    if (cached) {
      return cached;
    }

    const created = buildBrokersLaunchStyles(T, isDark, safeTop);
    if (BROKERS_LAUNCH_STYLES_CACHE.size >= MAX_BROKERS_LAUNCH_STYLES_CACHE) {
      const oldestKey = BROKERS_LAUNCH_STYLES_CACHE.keys().next().value;
      if (oldestKey !== undefined) BROKERS_LAUNCH_STYLES_CACHE.delete(oldestKey);
    }
    BROKERS_LAUNCH_STYLES_CACHE.set(key, created);

    return created;
  }

  return buildBrokersLaunchStyles(T, isDark, safeTop);
}

// Constructs the StyleSheet matching BrokersScreen's card and header layout.
function buildBrokersLaunchStyles(T: ThemeColors, isDark: boolean, safeTop: number) {
  const surface = isDark ? T.glass2 : '#FFFFFF';
  const softSurface = isDark ? 'rgba(255,255,255,0.045)' : '#F8FAFC';
  const dividerColor = isDark ? T.borderSubtle : 'rgba(15,23,42,0.08)';
  const cardBorder = isDark ? T.border : 'rgba(15,23,42,0.08)';

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: T.bg,
    },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 16,
      paddingRight: 16,
      paddingTop: safeTop + 8,
      paddingBottom: 8,
      gap: 8,
      backgroundColor: T.bg,
    },

    iconButton: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
    },

    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 48,
      marginHorizontal: 12,
      marginTop: 4,
      marginBottom: 10,
      paddingHorizontal: 12,
      gap: 12,
      borderRadius: 14,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
    },

    searchPlaceholder: {
      flex: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.xl,
      paddingVertical: 6,
      backgroundColor: 'transparent',
    },

    contractWarning: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 12,
      marginBottom: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245,158,11,0.38)' : 'rgba(217,119,6,0.30)',
      backgroundColor: isDark ? 'rgba(245,158,11,0.10)' : 'rgba(245,158,11,0.08)',
    },

    contractWarningText: {
      flex: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 17,
    },

    list: {
      flex: 1,
      paddingHorizontal: 12,
      paddingBottom: 14,
      gap: 10,
      overflow: 'hidden',
      backgroundColor: T.bg,
    },

    brokerRow: {
      minHeight: 76,
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      gap: 12,
      borderRadius: 16,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: T.border,
      shadowColor: isDark ? '#000000' : '#64748B',
      shadowOffset: { width: 0, height: isDark ? 4 : 2 },
      shadowOpacity: isDark ? 0.08 : 0.06,
      shadowRadius: isDark ? 16 : 8,
      elevation: isDark ? 4 : 1,
    },

    brokerRowDisabled: {
      borderColor: isDark ? 'rgba(245,158,11,0.30)' : 'rgba(217,119,6,0.22)',
      shadowOpacity: 0,
      elevation: 0,
    },

    avatar: {
      width: 46,
      height: 46,
      borderRadius: 14,
      backgroundColor: softSurface,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },

    avatarLogoTransparent: {
      backgroundColor: 'transparent',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)',
    },

    avatarImage: {
      width: 36,
      height: 36,
    },

    avatarFallbackText: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },

    brokerCopy: {
      flex: 1,
      minWidth: 0,
    },

    brokerName: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    brokerIdPill: {
      alignSelf: 'flex-start',
      maxWidth: '100%',
      marginTop: 5,
      paddingHorizontal: 8,
      minHeight: 24,
      borderRadius: 12,
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.10)',
    },

    brokerIdText: {
      color: '#0A84FF',
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    pendingConfigurationText: {
      marginTop: 6,
      color: '#F59E0B',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 15,
    },

    chevronSpace: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
    },

    footer: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      borderTopWidth: 1,
      borderTopColor: dividerColor,
      backgroundColor: surface,
    },

    footerText: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
    },
  });
}
