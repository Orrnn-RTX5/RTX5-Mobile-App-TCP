// =============================================================================
// FILE: src/features/settings/LegalDocumentScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays either the app's Terms and Conditions (`document="terms"`) or
// Privacy Policy (`document="privacy"`), pulling the structured text sections
// from legalDocumentViewModel.
//
// HOW IT WORKS:
// - Works both as a normal route and inside About's retained detail host
//   (`hosted={true}`).
// - On the Terms view, shows a yellow Trading Risk Notice banner plus a link
//   to the Privacy Policy web page. On the Privacy view, optionally shows a
//   "View online version" link if a web URL is configured for the build.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { Alert, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getConfiguredPrivacyPolicyUrl, resolveLegalUrl, RTX5_PRIVACY_POLICY_URL } from '../../config/legalLinks';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { safeRouterBack } from '../../utils/navigation';
import { getLegalDocument, type LegalDocument } from './legalDocumentViewModel';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Identifies whether this screen renders the Terms of Service or Privacy Policy copy.
export type LegalDocumentKind = 'terms' | 'privacy';

// Props supporting both standalone navigation and embedded presentation inside the About screen host.
export type LegalDocumentScreenProps = Readonly<{
  document: LegalDocumentKind;

  /** When true, shown from AboutDetailDestinationHost over About. */
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

/**
 * Displays legal agreements, privacy policies, and terms of service.
 */
export function LegalDocumentScreen({
  document,
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: LegalDocumentScreenProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const themeActive = !hosted || hostedActive;
  const isDark = useIsDarkTheme({ active: themeActive });

  // Memoize theme styles, selected legal document sections, and external privacy URL.
  const styles = useMemo(() => makeStyles(isDark), [isDark]);
  const legalDocument = useMemo(() => getLegalDocument(document), [document]);
  const privacyPolicyUrl = useMemo(() => {
    const resolved = resolveLegalUrl(getConfiguredPrivacyPolicyUrl(), RTX5_PRIVACY_POLICY_URL);
    return /webterminal\.orrnn\.com\/privacy\/?$/i.test(resolved) ? RTX5_PRIVACY_POLICY_URL : resolved;
  }, []);

  const iconColor = isDark ? '#60A5FA' : '#1D4ED8';
  const backIconColor = isDark ? '#F8FAFC' : '#050505';
  const isTermsDocument = document === 'terms';

  // Returns to the parent About host when embedded, or navigates back safely on a normal route.
  const handleBack = useCallback(() => {
    if (hosted && onHostedBack) {
      onHostedBack();
      return;
    }

    safeRouterBack(router, '/settings/about');
  }, [hosted, onHostedBack, router]);

  // Launches the Privacy Policy link from the Terms screen in the external browser (falling back to an alert with the URL).
  const openPrivacyPolicy = useCallback(async () => {
    if (!privacyPolicyUrl) {
      return;
    }

    try {
      await Linking.openURL(privacyPolicyUrl);
    } catch {
      Alert.alert('Privacy Policy', privacyPolicyUrl);
    }
  }, [privacyPolicyUrl]);

  // The web copy of the Privacy Policy, shown as a link at the end of the
  // in-app policy. Falls back to the canonical RTX5 Privacy Policy page when
  // omitted or when a build setting still points to the retired web-terminal path.
  const configuredPrivacyPolicyUrl = useMemo(() => {
    const configured = resolveLegalUrl(undefined, getConfiguredPrivacyPolicyUrl());
    if (!configured || /webterminal\.orrnn\.com\/privacy\/?$/i.test(configured)) {
      return RTX5_PRIVACY_POLICY_URL;
    }

    return configured;
  }, []);

  // Opens that web copy in the browser. This happens only when the user taps
  // the link; the in-app policy itself never leaves the app.
  const openConfiguredPrivacyPolicy = useCallback(async () => {
    if (!configuredPrivacyPolicyUrl) {
      return;
    }

    try {
      await Linking.openURL(configuredPrivacyPolicyUrl);
    } catch {
      Alert.alert('Privacy Policy', configuredPrivacyPolicyUrl);
    }
  }, [configuredPrivacyPolicyUrl]);

  return (
    <Screen noBottomInset style={styles.screen}>
      {/* Sticky header bar with back button and document title */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 0) + 8,
            paddingLeft: 18 + insets.left,
            paddingRight: 18 + insets.right,
          },
        ]}
      >
        <FastPressable
          onPress={handleBack}
          activateOnPressIn
          activateOnTouchStart
          latencyLabel="legal.back"
          unstable_pressDelay={0}
          hitSlop={12}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="arrow-back" size={28} color={backIconColor} />
        </FastPressable>
        <Text style={styles.headerTitle} numberOfLines={1}>{legalDocument.title}</Text>
      </View>

      {/* Scrollable legal document: hero card, optional risk warning, numbered sections, and web link */}
      <ScrollView
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom: Math.max(24, insets.bottom + 24),
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <LegalHero document={legalDocument} iconColor={iconColor} styles={styles} />

        {/* Amber trading risk disclosure banner displayed only on the Terms document */}
        {isTermsDocument ? (
          <View style={styles.noticePanel}>
            <View style={styles.noticeIcon}>
              <Ionicons name="warning-outline" size={18} color={isDark ? '#FBBF24' : '#B45309'} />
            </View>
            <View style={styles.noticeCopy}>
              <Text style={styles.noticeTitle}>Trading Risk Notice</Text>
              <Text style={styles.noticeText}>
                Trading involves risk. Demo and live account outcomes can differ, and every order decision remains your responsibility.
              </Text>
            </View>
          </View>
        ) : null}

        {/* Numbered policy clauses rendered as clean stacked cards */}
        <View style={styles.sectionList}>
          {legalDocument.sections.map((section, index) => (
            <View key={section.title} style={styles.section}>
              <View style={styles.sectionNumber}>
                <Text style={styles.sectionNumberText}>{String(index + 1).padStart(2, '0')}</Text>
              </View>
              <Text style={styles.sectionTitle}>{section.title}</Text>
              <Text style={styles.sectionBody}>{section.body}</Text>
            </View>
          ))}
        </View>

        {/* Terms page only: quick link out to the Privacy Policy web page */}
        {isTermsDocument && privacyPolicyUrl ? (
          <FastPressable
            style={styles.privacyLink}
            onPress={openPrivacyPolicy}
            latencyLabel="legal.privacyPolicy.open"
            hitSlop={8}
            accessibilityRole="link"
            accessibilityLabel="Privacy Policy"
          >
            <Ionicons name="shield-checkmark-outline" size={18} color={iconColor} />
            <Text style={styles.privacyLinkText}>Privacy Policy</Text>
            <Ionicons name="open-outline" size={16} color={iconColor} />
          </FastPressable>
        ) : null}

        {/* Privacy page only: a link to the web copy of the same policy. */}
        {!isTermsDocument && configuredPrivacyPolicyUrl ? (
          <FastPressable
            style={styles.privacyLink}
            onPress={openConfiguredPrivacyPolicy}
            latencyLabel="legal.privacyPolicy.online"
            hitSlop={8}
            accessibilityRole="link"
            accessibilityLabel="Open the Privacy Policy web page"
          >
            <Ionicons name="globe-outline" size={18} color={iconColor} />
            <Text style={styles.privacyLinkText}>View online version</Text>
            <Ionicons name="open-outline" size={16} color={iconColor} />
          </FastPressable>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

// Renders the top summary card showing the legal document's icon, title, subtitle, and updated date.
function LegalHero({
  document,
  iconColor,
  styles,
}: {
  document: LegalDocument;
  iconColor: string;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.hero}>
      <View style={styles.heroIcon}>
        <Ionicons name={document.icon} size={28} color={iconColor} />
      </View>
      <View style={styles.heroCopy}>
        <Text style={styles.heroTitle}>{document.title}</Text>
        <Text style={styles.heroSubtitle}>{document.subtitle}</Text>
        <Text style={styles.updatedLabel}>{document.updatedLabel}</Text>
      </View>
    </View>
  );
}

// Builds light/dark theme-aware styles for LegalDocumentScreen.
const makeStyles = (isDark: boolean) => {
  const palette = {
    bg: isDark ? '#121212' : '#F6F8FB',
    surface: isDark ? '#1E1E1E' : '#FFFFFF',
    text: isDark ? '#F8FAFC' : '#101828',
    muted: isDark ? '#94A3B8' : '#667085',
    soft: isDark ? '#CBD5E1' : '#344054',
    border: isDark ? 'rgba(148,163,184,0.18)' : '#E4E7EC',
    accentSoft: isDark ? 'rgba(96,165,250,0.14)' : '#EEF4FF',
    accent: isDark ? '#60A5FA' : '#1D4ED8',
    warningBg: isDark ? 'rgba(251,191,36,0.12)' : '#FFFBEB',
    warningBorder: isDark ? 'rgba(251,191,36,0.24)' : '#FDE68A',
  };

  return StyleSheet.create({
    // --- Screen Shell & Top Navigation Header ---
    screen: {
      flex: 1,
      backgroundColor: palette.bg,
    },

    header: {
      minHeight: 72,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingBottom: 12,
      backgroundColor: palette.surface,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },

    backButton: {
      width: 40,
      height: 42,
      alignItems: 'flex-start',
      justifyContent: 'center',
      marginRight: 10,
    },

    headerTitle: {
      flex: 1,
      color: palette.text,
      fontSize: FONT_SIZE.heading,
      lineHeight: 27,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    scroll: {
      flex: 1,
      backgroundColor: palette.bg,
    },

    content: {
      padding: 16,
    },

    // --- Document Hero Card ---
    hero: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 13,
      padding: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      shadowColor: isDark ? '#000000' : '#101828',
      shadowOpacity: isDark ? 0.2 : 0.06,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
      elevation: isDark ? 2 : 1,
    },

    heroIcon: {
      width: 52,
      height: 52,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.accentSoft,
    },

    heroCopy: {
      flex: 1,
      minWidth: 0,
    },

    heroTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.title,
      lineHeight: 24,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    heroSubtitle: {
      color: palette.muted,
      fontSize: FONT_SIZE.md,
      lineHeight: 18,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
      marginTop: 3,
    },

    updatedLabel: {
      color: palette.soft,
      fontSize: FONT_SIZE.xs,
      lineHeight: 15,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      marginTop: 7,
      textTransform: 'uppercase',
    },

    // --- Trading Risk Warning Banner ---
    noticePanel: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      marginTop: 14,
      padding: 14,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.warningBorder,
      backgroundColor: palette.warningBg,
    },

    noticeIcon: {
      width: 34,
      height: 34,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(251,191,36,0.12)' : '#FEF3C7',
    },

    noticeCopy: {
      flex: 1,
      minWidth: 0,
    },

    noticeTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.base,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    noticeText: {
      color: palette.soft,
      fontSize: FONT_SIZE.md,
      lineHeight: 19,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      marginTop: 3,
    },

    // --- Numbered Clause Cards & External Web Link Button ---
    sectionList: {
      marginTop: 14,
      gap: 10,
    },

    section: {
      padding: 15,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
    },

    sectionNumber: {
      alignSelf: 'flex-start',
      minWidth: 32,
      height: 22,
      paddingHorizontal: 7,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 9,
      backgroundColor: palette.accentSoft,
    },

    sectionNumberText: {
      color: palette.accent,
      fontSize: FONT_SIZE.xs,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0,
    },

    sectionTitle: {
      color: palette.text,
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
      marginBottom: 6,
    },

    sectionBody: {
      color: palette.soft,
      fontSize: FONT_SIZE.base,
      lineHeight: 21,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },

    privacyLink: {
      marginTop: 14,
      minHeight: 50,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
    },

    privacyLinkText: {
      color: palette.accent,
      fontSize: FONT_SIZE.lg,
      lineHeight: 20,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },
  });
};
