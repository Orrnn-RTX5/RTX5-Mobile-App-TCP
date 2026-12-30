// =============================================================================
// FILE: src/features/settings/AboutScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Implements the "About" screen (app logo, RTX5 branding, version/build number,
// and action rows like Rate Experience, User Guide, Privacy Policy, Account
// Deletion, and Contact Developer) plus the Account Deletion / Contact
// Developer request screen (`DeveloperContactRequestScreen`).
//
// HOW IT WORKS:
// 1. `AboutScreen` wraps `AboutScreenInner` and delays focus transitions by one
//    animation frame (`useNextFrameValue`) so switching sidebar tabs feels
//    smooth.
// 2. Tapping rows on the About screen opens either the app store (Rate), the
//    retained User Guide sidebar screen, or an instant overlay managed by
//    `AboutDetailDestinationHost` (Privacy Policy, Account Deletion, Contact
//    Developer).
// 3. `DeveloperContactRequestScreen` handles two modes:
//    - `'contact-developer'`: delegates straight to `BugReportScreen`.
//    - `'account-deletion'`: shows the structured `ContactDeveloperScreen` form
//      pre-filled with the user's account ID and broker server, validates the
//      email and consent checkbox, lets the user view the Privacy Policy inline
//      without losing typed form text, and opens a pre-filled `mailto:` email.
//
// WORDS USED:
// - Retained host / overlay: a pre-mounted layer shown instantly on top of the
//   app instead of pushing a new navigation screen.
// - Safe area insets: padding at the top/bottom of the screen so UI avoids the
//   phone's notch, status bar, and home gesture bar.
// - mailto URL: a special link (`mailto:dev@example.com?subject=...`) that
//   opens the phone's default email app with the subject and body pre-filled.
// =============================================================================

/**
 * Settings Feature UI: AboutScreen
 *
 * Reference-style app About screen with RTX5 identity, rating, guide, and
 * developer contact actions.
 */

import Ionicons from '@expo/vector-icons/Ionicons';
import { AppMenuIcon } from '../../ui/components/AppMenuIcon';
import { useIsFocused } from '@react-navigation/native';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  AppState,
  BackHandler,
  Dimensions,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { resolveAppDisplayVersion } from '../../config/appDisplayVersion';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import {
  getConfiguredDeveloperEmail,
  getConfiguredPrivacyPolicyUrl,
  resolveLegalUrl,
  RTX5_PRIVACY_POLICY_URL,
} from '../../config/legalLinks';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { useUIState } from '../../state/uiState';
import { AppLogo } from '../../ui/components/AppLogo';
import { FastPressable } from '../../ui/components/FastPressable';
import { IosSettingsStackBackButton } from '../../ui/components/IosSettingsStackBackButton';
import { Screen } from '../../ui/components/Screen';
import { useRetainedRouteContentReady } from '../../ui/components/DeferredRouteMount';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../ui/components/sidebarDrawerController';
import { GDark } from '../../ui/theme/glass';
import { safeRouterBack } from '../../utils/navigation';
import { runImmediateAction } from '../../utils/actionLatency';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';
import { useTranslation } from '../../i18n/useTranslation';
import { warmSettingsDestinationModule } from '../../utils/settingsRouteWarmup';
import { BugReportScreen } from './BugReportScreen';
import { primeBugReportContext } from './bugReportRuntime';
import { SettingsVectorIcon } from './SettingsScreen/SettingsVectorIcons';
import {
  ABOUT_LINK_CHEVRON,
  ABOUT_STAR,
  makeAboutStyles,
  type AboutStyles,
} from './AboutScreen.styles';
import {
  ABOUT_ACTIONS,
  ABOUT_CONTACT_CATEGORIES,
  ABOUT_EXTERNAL_LINKS,
  ACCOUNT_DELETION_TITLE_OPTIONS,
  buildAccountDeletionRequestMessage,
  buildDeveloperMailto,
  formatAboutPlatform,
  getAboutContactCategory,
  getAboutStoreTarget,
  isValidDeveloperContactEmail,
  resolveAboutBuildLabel,
  type AboutAction,
  type AboutContactCategory,
  type AccountDeletionTitlePreset,
} from './aboutViewModel';

// Minimal shape of Expo's Android config block used to read the Play Store package name.
type ExpoAndroidConfig = {
  package?: string;
};

// Fixed 5-star index array for the "Rate your experience" row and bottom scroll spacing constant.
const RATING_STARS = [0, 1, 2, 3, 4] as const;
const CONTACT_DETAILS_VISIBLE_GAP = 24;

// Measured vertical position and height of the multiline Details field for keyboard scrolling.
type ContactDetailsLayout = {
  y: number;
  height: number;
};

// Supported modes for the developer contact screen (bug report vs. account deletion request).
type DeveloperContactMode = 'contact-developer' | 'account-deletion';

// Mount About's retained identity and action rows before it is selected so the
// first sidebar reveal is complete.
const ABOUT_BODY_PREWARM_DELAY_MS = 0;

// Let the native Android/iOS Stack push settle before flipping AboutScreen's focus flag
// (full identity + action rows already paint on Frame 0).
const ABOUT_FOCUS_TRANSITION_DELAY_MS = 260;

// Defer live ReactEditText/UITextField instantiation on Account Deletion strictly past
// the ~250ms push slide (Frame 0 renders identical lightweight tappable visual boxes).
const CONTACT_INPUTS_INTERACTIVE_DEFER_MS = 260;

const ABOUT_ACTION_WARMUP_ROUTES: Partial<Record<AboutAction['id'], string>> = {
  'user-guide': '/settings/user-guide',
  'account-deletion': '/settings/account-deletion',
  'contact-developer': '/settings/contact-developer',
};

/**
 * Displays information about the app version, copyright, and developer details.
 */
export const AboutScreenInner = memo(function AboutScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  // Wait until this retained screen is warmed up or focused before rendering its body content.
  const routeBodyReady = useRetainedRouteContentReady(
    isScreenFocused, ABOUT_BODY_PREWARM_DELAY_MS,
  );

  // Navigation, theme, localization, safe-area padding, and version metadata read from app config.
  const router = useRouter();
  const pathname = usePathname();
  const routeParams = useLocalSearchParams<{ from?: string }>();
  const showIosSettingsBack = (Platform.OS === 'ios' || Platform.OS === 'android') && routeParams.from === 'settings';
  const isDark = useIsDarkTheme();
  const { t } = useTranslation();
  const styles = useMemo(() => makeAboutStyles(isDark), [isDark]);
  const insets = useSafeAreaInsets();
  const hideActionSheet = useUIState((s) => s.hideActionSheet);
  const menuIconColor = isDark ? GDark.text : '#050505';
  const actionChevronColor = isDark ? GDark.textMuted : ABOUT_LINK_CHEVRON;
  const androidConfig = Constants.expoConfig?.android as ExpoAndroidConfig | undefined;
  const appName = Constants.expoConfig?.name ?? 'RTX5';
  const nativeAppVersion = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'Local';
  const appBuildVersion = Application.nativeBuildVersion ?? Constants.nativeBuildVersion ?? '';
  const appVersion = resolveAppDisplayVersion(nativeAppVersion);
  const androidPackageName = androidConfig?.package ?? ABOUT_EXTERNAL_LINKS.androidPackageName;
  const buildLabel = resolveAboutBuildLabel({
    appVersion,
    appBuildVersion,
  });

  // Opens the app sidebar drawer right away and dismisses any open bottom sheet afterward.
  const handleOpenMenu = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  // Launches the native Google Play / App Store listing, falling back to the browser URL if needed.
  const handleRateExperience = useCallback(async () => {
    const target = getAboutStoreTarget(Platform.OS, {
      ...ABOUT_EXTERNAL_LINKS,
      androidPackageName,
      iosAppStoreId: process.env.EXPO_PUBLIC_IOS_APP_STORE_ID,
    });

    try {
      await Linking.openURL(target.primaryUrl);
    } catch {
      try {
        await Linking.openURL(target.fallbackUrl);
      } catch {
        Alert.alert(`Open ${target.storeLabel}`, t('The store listing could not be opened on this device.'));
      }
    }
  }, [androidPackageName, t]);

  // Privacy Policy opens the same external RTX5 Privacy Policy URL used on Demo Account.
  const handleOpenPrivacyPolicy = useCallback(() => {
    const privacyPolicyUrl = resolveLegalUrl(getConfiguredPrivacyPolicyUrl(), RTX5_PRIVACY_POLICY_URL);
    void Linking.openURL(privacyPolicyUrl).catch(() => {
      Alert.alert(t('Privacy Policy'), privacyPolicyUrl);
    });
  }, [t]);

  /**
   * Routes About actions: Privacy Policy opens the external RTX5 Privacy Policy URL
   * (matching Demo Account), while in-app About sub-pages (`/settings/account-deletion`,
   * `/settings/contact-developer`, `/settings/user-guide`) push onto the native Stack.
   */
  const handleAboutAction = useCallback((action: AboutAction) => {
    runImmediateAction(`about.${action.id}.open`, () => {
      switch (action.id) {
        case 'rate-experience':
          void handleRateExperience();
          return;
        case 'user-guide':
          router.push({ pathname: '/settings/user-guide', params: { from: 'about' } });
          return;
        case 'privacy-policy':
          handleOpenPrivacyPolicy();
          return;
        case 'account-deletion':
          router.push('/settings/account-deletion');
          return;
        case 'contact-developer':
          primeBugReportContext(pathname);
          router.push('/settings/contact-developer');
          return;
      }
    });
  }, [handleOpenPrivacyPolicy, handleRateExperience, pathname, router]);

  return (
    <Screen noBottomInset style={styles.screen}>
      {/* Top bar with iOS Back (when pushed from Settings) or hamburger menu icon and "About" title */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 0) + 6,
            paddingLeft: 18 + insets.left,
            paddingRight: 18 + insets.right,
          },
        ]}
      >
        {showIosSettingsBack ? (
          <IosSettingsStackBackButton
            color={menuIconColor}
            latencyLabel="about.back"
            style={styles.menuButton}
          />
        ) : (
          <FastPressable
            onPress={handleOpenMenu}
            activateOnTouchStart={Platform.OS !== 'ios'}
            latencyLabel="about.menu"
            hitSlop={12}
            style={styles.menuButton}
            accessibilityRole="button"
            accessibilityLabel="Open menu"
          >
            <AppMenuIcon color={menuIconColor} />
          </FastPressable>
        )}
        <Text style={styles.headerTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t('About')}</Text>
      </View>

      {/* Main About body: app logo, RTX5 wordmark, version label, and tappable action rows */}
      {routeBodyReady ? (
        <ScrollView
          style={styles.content}
          contentContainerStyle={
            Platform.OS === 'ios'
              ? {
                flexGrow: 1,
                paddingBottom: Math.max(insets.bottom, 16) + 16,
                paddingLeft: insets.left,
                paddingRight: insets.right,
              }
              : {
                flexGrow: 1,
                paddingLeft: insets.left,
                paddingRight: insets.right,
              }
          }
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.identity}>
            <AppLogo style={styles.logo} />
            <AppNameMark appName={appName} styles={styles} />
            <Text style={styles.buildLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{buildLabel}</Text>
          </View>

          <View style={styles.actions}>
            {ABOUT_ACTIONS.map((action) => (
              <AboutActionRow
                key={action.id}
                action={action}
                onPress={() => handleAboutAction(action)}
                onPressIn={() => {
                  const warmupRoute = ABOUT_ACTION_WARMUP_ROUTES[action.id];
                  if (warmupRoute) {
                    warmSettingsDestinationModule(warmupRoute);
                  }
                }}
                styles={styles}
                chevronColor={actionChevronColor}
              />
            ))}
          </View>
        </ScrollView>
      ) : <View style={styles.content} />}

    </Screen>
  );
});

// Public route entry point for the About screen. Lets the native Stack push settle
// before flipping focus so opening the screen never stutters on Frame 1.
export function AboutScreen() {
  const isScreenFocused = useIsFocused();
  const transitionReady = useDeferredActiveFlag(
    isScreenFocused,
    Platform.OS === 'ios' || Platform.OS === 'android' ? ABOUT_FOCUS_TRANSITION_DELAY_MS : 0,
  );
  const deferredScreenFocused = useNextFrameValue(transitionReady);
  return <AboutScreenInner isScreenFocused={deferredScreenFocused} />;
}

// Props accepted by `DeveloperContactRequestScreen`, supporting both hosted
// overlay mode (inside `AboutDetailDestinationHost`) and standalone navigation.
export type DeveloperContactRequestScreenProps = Readonly<{
  mode: DeveloperContactMode;
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

// Stateful controller screen for "Contact Developer" (delegates to
// `BugReportScreen`) and "Request Account Deletion" (renders the pre-filled
// email request form and optional in-app Privacy Policy overlay).
export function DeveloperContactRequestScreen({
  mode,
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: DeveloperContactRequestScreenProps) {
  // Resolve theme, safe-area insets, app build metadata, and active trading account details.
  const router = useRouter();
  const themeActive = !hosted || hostedActive;
  const isDark = useIsDarkTheme({ active: themeActive });
  const { t } = useTranslation();
  const styles = useMemo(() => makeAboutStyles(isDark), [isDark]);
  const insets = useSafeAreaInsets();
  const appName = Constants.expoConfig?.name ?? 'RTX5';
  const nativeAppVersion = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'Local';
  const appBuildVersion = Application.nativeBuildVersion ?? Constants.nativeBuildVersion ?? '';
  const appVersion = resolveAppDisplayVersion(nativeAppVersion);
  const platformLabel = formatAboutPlatform(Platform.OS);
  const accountDetails = useUserPreferences((s) => s.accountDetails);
  const isAccountDeletion = mode === 'account-deletion';

  // Controlled form state for category selection, sender info, subject, message body, and consent.
  const [categorySheetOpen, setCategorySheetOpen] = useState(false);
  const [selectedContactCategory, setSelectedContactCategory] = useState<AboutContactCategory | null>(() =>
    isAccountDeletion ? getAboutContactCategory('account-deletion') : null,
  );

  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactTitle, setContactTitle] = useState(() => (isAccountDeletion ? 'Account deletion request' : ''));

  // Builds the structured deletion-request email body (Account login & Server) included on send.
  const buildDeletionMessage = useCallback(
    () =>
      buildAccountDeletionRequestMessage({
        accountId: accountDetails?.id,
        server: accountDetails?.server,
      }),
    [accountDetails?.id, accountDetails?.server],
  );

  const [contactMessage, setContactMessage] = useState('');
  const [contactConsent, setContactConsent] = useState(false);

  // Keep Account Deletion category and default subject synced without pre-filling the Details input.
  useEffect(() => {
    if (!isAccountDeletion) {
      return;
    }

    setSelectedContactCategory(getAboutContactCategory('account-deletion'));
    setContactTitle((current) => (current.trim().length > 0 ? current : 'Account deletion request'));
  }, [isAccountDeletion]);

  // Opens a mailto or external URL in the device's default app, alerting if no handler exists.
  const openExternalUrl = async (url: string, failureTitle: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert(failureTitle, t('No installed app can open this link on the current device.'));
    }
  };

  // Opens the external RTX5 Privacy Policy page in the device browser
  // without unmounting or losing text entered in the Account Deletion form.
  const handleOpenPrivacyPolicy = useCallback(() => {
    Keyboard.dismiss();
    void Linking.openURL(RTX5_PRIVACY_POLICY_URL).catch(() => {
      Alert.alert(t('Privacy Policy'), RTX5_PRIVACY_POLICY_URL);
    });
  }, [t]);

  // Validates the sender's email address, builds the pre-filled mailto link, and launches the email app.
  const handleSendDeveloperMessage = () => {
    if (!isValidDeveloperContactEmail(contactEmail)) {
      Alert.alert(t('Contact Developer'), t('Please enter a valid email address before sending.'));
      return;
    }

    const trimmedDetails = contactMessage.trim();
    const outboundMessage = isAccountDeletion
      ? `${buildDeletionMessage()}${trimmedDetails ? `\n\nAdditional details:\n${trimmedDetails}` : ''}`
      : contactMessage;

    const mailtoUrl = buildDeveloperMailto({
      appName,
      appVersion,
      appBuildVersion,
      platform: platformLabel,
      category: selectedContactCategory,
      requesterName: contactName,
      requesterEmail: contactEmail,
      title: contactTitle,
      message: outboundMessage,
      developerEmail: getConfiguredDeveloperEmail(),
    });

    void openExternalUrl(mailtoUrl, isAccountDeletion ? t('Request Account Deletion') : t('Contact Developer'));
  };

  // Closes the hosted overlay or navigates back to About when opened as a standalone route.
  const handleClose = useCallback(() => {
    setCategorySheetOpen(false);
    if (hosted && onHostedBack) {
      onHostedBack();
      return;
    }

    safeRouterBack(router, '/settings/about');
  }, [hosted, onHostedBack, router]);

  // Contact Developer / Report a Bug delegates straight to the dedicated BugReportScreen.
  if (!isAccountDeletion) {
    return (
      <BugReportScreen
        active={!hosted || hostedActive}
        insetsTop={insets.top}
        insetsBottom={insets.bottom}
        onClose={handleClose}
      />
    );
  }

  // Account Deletion renders the structured form with an external Privacy Policy link.
  return (
    <ContactDeveloperScreen
      appName={appName}
      appVersion={appVersion}
      appBuildVersion={appBuildVersion}
      platformLabel={platformLabel}
      recipientEmail={getConfiguredDeveloperEmail()}
      accountId={accountDetails?.id}
      serverName={accountDetails?.server}
      screenTitle={isAccountDeletion ? t('Request Account Deletion') : t('Contact Developer')}
      heroTitle={isAccountDeletion ? `${appName} ${t('Account Deletion')}` : `${appName} ${t('support')}`}
      heroText={
        isAccountDeletion
          ? t('Send a dedicated request to delete your app account and related personal data.')
          : t('Send a structured request to the developer team. Include the area, title, and details so the issue can be reviewed clearly.')
      }
      detailsPlaceholder={
        isAccountDeletion
          ? t('Add any extra account deletion details here')
          : t('Describe your problem in detail here')
      }
      categoryLocked={isAccountDeletion}
      titlePresets={isAccountDeletion ? ACCOUNT_DELETION_TITLE_OPTIONS : undefined}
      name={contactName}
      email={contactEmail}
      title={contactTitle}
      message={contactMessage}
      consentAccepted={contactConsent}
      selectedCategory={selectedContactCategory}
      categorySheetOpen={categorySheetOpen}
      insetsTop={insets.top}
      insetsBottom={insets.bottom}
      insetsLeft={insets.left}
      insetsRight={insets.right}
      isDark={isDark}
      onChangeName={setContactName}
      onChangeEmail={setContactEmail}
      onChangeTitle={setContactTitle}
      onChangeMessage={setContactMessage}
      onToggleConsent={() => setContactConsent((value) => !value)}
      onOpenCategorySheet={() => setCategorySheetOpen(true)}
      onCloseCategorySheet={() => setCategorySheetOpen(false)}
      onSelectCategory={(category) => {
        setSelectedContactCategory(category);
        setCategorySheetOpen(false);
      }}
      onOpenPrivacyPolicy={handleOpenPrivacyPolicy}
      onClose={handleClose}
      onSend={handleSendDeveloperMessage}
      sendAccessibilityLabel={
        isAccountDeletion ? 'Send account deletion request' : 'Send developer support request'
      }
      styles={styles}
    />
  );
}

// Renders the app name ("RTX5") with the trailing "5" highlighted in gold.
function AppNameMark({ appName, styles }: { appName: string; styles: AboutStyles }) {
  const accentMatch = appName.match(/^(.*?)(5)$/);

  if (!accentMatch) {
    return <Text style={styles.appName} numberOfLines={1}>{appName}</Text>;
  }

  return (
    <Text style={styles.appName} numberOfLines={1}>
      {accentMatch[1]}
      <Text style={styles.appNameAccent}>{accentMatch[2]}</Text>
    </Text>
  );
}

// Single tappable row on the About screen (shows 5 gold stars for the rating
// row, or a right-pointing chevron arrow for every other destination row).
function AboutActionRow({
  action,
  onPress,
  onPressIn,
  styles,
  chevronColor,
}: {
  action: AboutAction;
  onPress: () => void;
  onPressIn?: () => void;
  styles: AboutStyles;
  chevronColor: string;
}) {
  const { t } = useTranslation();
  const isRating = action.id === 'rate-experience';

  return (
    <FastPressable
      onPress={onPress}
      onPressIn={onPressIn}
      activateOnPressIn={Platform.OS !== 'ios'}
      unstable_pressDelay={0}
      latencyLabel={`about.${action.id}`}
      style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
      accessibilityRole="button"
      accessibilityLabel={action.title}
    >
      <Text style={styles.actionLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t(action.title)}</Text>
      {isRating ? (
        <View style={styles.stars} pointerEvents="none">
          {RATING_STARS.map((star) => (
            <Ionicons key={star} name="star" size={30} color={ABOUT_STAR} />
          ))}
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={30} color={chevronColor} />
      )}
    </FastPressable>
  );
}

// Presentational form UI for account deletion / developer support requests.
// Handles email validation, required-field gating for the SEND button, and
// scrolling the multiline Details box above the phone's on-screen keyboard.
function ContactDeveloperScreen({
  appName,
  appVersion,
  appBuildVersion,
  platformLabel,
  recipientEmail,
  accountId,
  serverName,
  screenTitle,
  heroTitle,
  heroText,
  detailsPlaceholder,
  categoryLocked = false,
  titlePresets,
  name,
  email,
  title,
  message,
  consentAccepted,
  selectedCategory,
  categorySheetOpen,
  insetsTop,
  insetsBottom,
  insetsLeft = 0,
  insetsRight = 0,
  isDark,
  onChangeName,
  onChangeEmail,
  onChangeTitle,
  onChangeMessage,
  onToggleConsent,
  onOpenCategorySheet,
  onCloseCategorySheet,
  onSelectCategory,
  onOpenPrivacyPolicy,
  onClose,
  onSend,
  sendAccessibilityLabel,
  styles,
}: {
  appName: string;
  appVersion: string;
  appBuildVersion: string | null;
  platformLabel: string;
  recipientEmail: string;
  accountId?: string | number | null;
  serverName?: string | null;
  screenTitle?: string;
  heroTitle?: string;
  heroText?: string;
  detailsPlaceholder?: string;
  categoryLocked?: boolean;
  titlePresets?: readonly AccountDeletionTitlePreset[];
  name: string;
  email: string;
  title: string;
  message: string;
  consentAccepted: boolean;
  selectedCategory: AboutContactCategory | null;
  categorySheetOpen: boolean;
  insetsTop: number;
  insetsBottom: number;
  insetsLeft?: number;
  insetsRight?: number;
  isDark: boolean;
  onChangeName: (value: string) => void;
  onChangeEmail: (value: string) => void;
  onChangeTitle: (value: string) => void;
  onChangeMessage: (value: string) => void;
  onToggleConsent: () => void;
  onOpenCategorySheet: () => void;
  onCloseCategorySheet: () => void;
  onSelectCategory: (category: AboutContactCategory) => void;
  onOpenPrivacyPolicy: () => void;
  onClose: () => void;
  onSend: () => void;
  sendAccessibilityLabel?: string;
  styles: AboutStyles;
}) {
  // Theme icon/placeholder colors and layout/keyboard measurement refs for the scrollable form.
  const { t } = useTranslation();
  const iconColor = isDark ? GDark.text : '#050505';
  const placeholderColor = isDark ? 'rgba(235,235,245,0.34)' : '#94A3B8';
  const categoryChevronColor = isDark ? GDark.textMuted : '#7B7B7B';
  const categoryCheckColor = isDark ? '#60A5FA' : '#2563EB';
  const [detailsFocused, setDetailsFocused] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [titleDropdownOpen, setTitleDropdownOpen] = useState(false);
  const [inputsInteractive, setInputsInteractive] = useState(
    Platform.OS !== 'android' && Platform.OS !== 'ios',
  );
  const contactInputRefs = useRef<Partial<Record<'name' | 'email' | 'title' | 'details', TextInput | null>>>({});
  const pendingContactFocusRef = useRef<'name' | 'email' | 'title' | 'details' | null>(null);

  useEffect(() => {
    if (inputsInteractive) {
      return undefined;
    }
    const timerId = setTimeout(() => {
      setInputsInteractive(true);
    }, CONTACT_INPUTS_INTERACTIVE_DEFER_MS);
    return () => clearTimeout(timerId);
  }, [inputsInteractive]);

  const promoteContactInputAndFocus = useCallback((fieldKey: 'name' | 'email' | 'title' | 'details') => {
    pendingContactFocusRef.current = fieldKey;
    setInputsInteractive(true);
  }, []);

  useEffect(() => {
    if (!inputsInteractive || !pendingContactFocusRef.current) {
      return undefined;
    }
    const fieldKey = pendingContactFocusRef.current;
    pendingContactFocusRef.current = null;
    const rafId = requestAnimationFrame(() => {
      if (AppState.currentState === 'active') {
        contactInputRefs.current[fieldKey]?.focus();
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [inputsInteractive]);
  const contactScrollRef = useRef<ScrollView>(null);
  const contactScrollViewportRef = useRef<View>(null);
  const detailsCardRef = useRef<View>(null);
  const detailsFieldRef = useRef<View>(null);
  const contactScrollYRef = useRef(0);
  const detailsFocusedRef = useRef(false);
  const keyboardVisibleRef = useRef(false);
  const detailsCardLayoutRef = useRef<ContactDetailsLayout | null>(null);
  const detailsLayoutRef = useRef<ContactDetailsLayout | null>(null);
  const detailsScrollRafRef = useRef<number | null>(null);
  const detailsScrollTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const keyboardTopRef = useRef(Number.POSITIVE_INFINITY);
  const scrollViewportHeightRef = useRef(0);

  // Derive email validation state and enable SEND only when every required field and consent is filled.
  const trimmedEmail = email.trim();
  const isEmailValid = isValidDeveloperContactEmail(email);
  const emailError =
    trimmedEmail.length > 0 && !isEmailValid
      ? t('Enter a valid email address.')
      : undefined;

  const canSend =
    name.trim().length > 0 &&
    isEmailValid &&
    selectedCategory !== null &&
    title.trim().length > 0 &&
    (categoryLocked || message.trim().length > 0) &&
    consentAccepted;

  // Fallback copy used if optional title/hero/placeholder props are omitted.
  const resolvedScreenTitle = screenTitle ?? t('Contact Developer');
  const resolvedHeroText =
    heroText ??
    t('Send a structured request to the developer team. Include the area, title, and details so the issue can be reviewed clearly.');

  const resolvedDetailsPlaceholder = detailsPlaceholder ?? t('Describe your problem in detail here');
  const resolvedSendAccessibilityLabel = sendAccessibilityLabel ?? 'Send developer support request';
  const resolvedAccountLogin = String(accountId ?? '').trim() || t('Not provided');
  const resolvedServerName = serverName?.trim() || t('Not provided');
  const resolvedAppSummary = `${appName} v${appVersion} · ${platformLabel}`;
  const resolvedHeroTitle = heroTitle ?? `${appName} ${t('Account Deletion')}`;
  void appBuildVersion;
  const heroIconKey = categoryLocked ? 'person-remove-outline' : 'headset-outline';
  const heroIconColor = categoryLocked
    ? (isDark ? '#FB7185' : '#E11D48')
    : categoryCheckColor;
  const heroTitleAccentMatch = resolvedHeroTitle.match(/^([A-Za-z]+)(5)(\s+.*)$/);

  const clearScheduledDetailsScroll = useCallback(() => {
    if (detailsScrollRafRef.current !== null) {
      cancelAnimationFrame(detailsScrollRafRef.current);
      detailsScrollRafRef.current = null;
    }
    if (detailsScrollTimersRef.current.length > 0) {
      for (const timer of detailsScrollTimersRef.current) {
        clearTimeout(timer);
      }
      detailsScrollTimersRef.current = [];
    }
  }, []);

  // Fallback scroll calculation using cached layout positions when window measurement isn't available.
  const scrollDetailsFromLayout = useCallback((animated = true) => {
    const cardLayout = detailsCardLayoutRef.current;
    const layout = cardLayout ?? detailsLayoutRef.current;
    const viewportHeight = scrollViewportHeightRef.current;

    if (!layout || viewportHeight <= 0) {
      return;
    }

    const visibleHeight = Math.max(0, viewportHeight - CONTACT_DETAILS_VISIBLE_GAP);
    const nextY = Math.max(0, layout.y + layout.height - visibleHeight);
    if (nextY > contactScrollYRef.current + 1) {
      contactScrollRef.current?.scrollTo({ y: nextY, animated });
    }
  }, []);

  // Measures the full Details card in screen coordinates and scrolls it cleanly above the
  // sticky SEND footer and on-screen keyboard whenever any part of it is covered.
  const scrollDetailsAboveKeyboard = useCallback((animated = true) => {
    if (!detailsFocusedRef.current) {
      return;
    }

    const scrollView = contactScrollRef.current;
    const scrollViewport = contactScrollViewportRef.current;
    const targetView = detailsCardRef.current ?? detailsFieldRef.current;

    if (!scrollView || !scrollViewport || !targetView) {
      scrollDetailsFromLayout(animated);
      return;
    }

    scrollViewport.measureInWindow((_scrollX, scrollY, _scrollWidth, scrollHeight) => {
      targetView.measureInWindow((_fieldX, fieldY, _fieldWidth, fieldHeight) => {
        if (!detailsFocusedRef.current) {
          return;
        }
        if (scrollHeight <= 0 || fieldHeight <= 0) {
          scrollDetailsFromLayout(animated);
          return;
        }

        // Derive the exact live ScrollView offset from content geometry so native Android
        // caret auto-scroll cannot leave `contactScrollYRef` stale and undershoot.
        const cardLayout = detailsCardLayoutRef.current;
        if (detailsCardRef.current && cardLayout) {
          const liveScrollY = Math.max(0, cardLayout.y - (fieldY - scrollY));
          if (Math.abs(liveScrollY - contactScrollYRef.current) > 1) {
            contactScrollYRef.current = liveScrollY;
          }
        }

        const keyboardTop = keyboardTopRef.current;
        const scrollViewportBottom = scrollY + scrollHeight;
        const visibleBottom = Math.min(scrollViewportBottom, keyboardTop) - CONTACT_DETAILS_VISIBLE_GAP;
        const effectiveViewportHeight = Math.max(0, visibleBottom - scrollY);
        let overlap = fieldY + fieldHeight - visibleBottom;

        // On ultra-short landscape viewports (e.g. iPhone landscape with keyboard open) where
        // the Details card is taller than the visible strip, align its top cleanly instead of
        // scrolling the heading and typing cursor off the top of the screen.
        if (overlap > 0 && fieldHeight > effectiveViewportHeight) {
          const maxSafeOverlap = Math.max(0, fieldY - (scrollY + 8));
          overlap = Math.min(overlap, maxSafeOverlap);
        }

        if (overlap > 1) {
          scrollView.scrollTo({ y: Math.max(0, contactScrollYRef.current + overlap), animated });
        }
      });
    });
  }, [scrollDetailsFromLayout]);

  // Runs the keyboard scroll adjustment immediately and again after the Android/iOS IME
  // animation settles so the entire Details box clears the SEND footer cleanly.
  const scheduleDetailsScrollAboveKeyboard = useCallback((animated = true) => {
    clearScheduledDetailsScroll();
    detailsScrollRafRef.current = requestAnimationFrame(() => {
      detailsScrollRafRef.current = null;
      scrollDetailsAboveKeyboard(animated);
    });
    const settleDelays = Platform.OS === 'android' ? [120, 260, 420] : [120, 320, 480];
    detailsScrollTimersRef.current = settleDelays.map((delayMs) =>
      setTimeout(() => {
        scrollDetailsAboveKeyboard(animated);
      }, delayMs),
    );
  }, [clearScheduledDetailsScroll, scrollDetailsAboveKeyboard]);

  // Records keyboard height/position when opened and scrolls the Details field into view if focused.
  const handleKeyboardShow = useCallback((event: KeyboardEvent) => {
    const nextKeyboardInset = Math.max(event.endCoordinates.height, 0);
    const nextKeyboardTop = event.endCoordinates.screenY;
    const windowMetrics = Dimensions.get('window');
    const isDockedBottomKeyboard =
      nextKeyboardInset > 0 &&
      (Platform.OS !== 'ios' ||
        ((!event.endCoordinates.width || event.endCoordinates.width >= windowMetrics.width * 0.85) &&
          nextKeyboardTop + nextKeyboardInset >= windowMetrics.height - 32));

    keyboardTopRef.current = isDockedBottomKeyboard ? nextKeyboardTop : Number.POSITIVE_INFINITY;
    keyboardVisibleRef.current = isDockedBottomKeyboard;
    setKeyboardVisible(isDockedBottomKeyboard);

    if (detailsFocusedRef.current && isDockedBottomKeyboard) {
      scheduleDetailsScrollAboveKeyboard();
    }
  }, [scheduleDetailsScrollAboveKeyboard]);

  // Handles iOS QuickType / InputAccessoryView frame updates (iPhone 15/16 Pro & iOS 18/26).
  const handleIosKeyboardChangeFrame = useCallback((event: KeyboardEvent) => {
    if (!keyboardVisibleRef.current) {
      return;
    }
    const nextHeight = Math.max(event.endCoordinates.height, 0);
    const nextTop = event.endCoordinates.screenY;
    const windowMetrics = Dimensions.get('window');
    if (nextHeight <= 0 || nextTop >= windowMetrics.height - 8) {
      keyboardTopRef.current = Number.POSITIVE_INFINITY;
      keyboardVisibleRef.current = false;
      setKeyboardVisible(false);
      return;
    }
    handleKeyboardShow(event);
  }, [handleKeyboardShow]);

  // Resets stored keyboard measurements when the on-screen keyboard closes.
  const handleKeyboardHide = useCallback(() => {
    keyboardTopRef.current = Number.POSITIVE_INFINITY;
    keyboardVisibleRef.current = false;
    setKeyboardVisible(false);
    clearScheduledDetailsScroll();
  }, [clearScheduledDetailsScroll]);

  // Subscribe to native keyboard show/hide events so the bottom padding and scroll position stay accurate.
  useEffect(() => {
    const keyboardWillShowSubscription = Platform.OS === 'ios'
      ? Keyboard.addListener('keyboardWillShow', handleKeyboardShow)
      : null;
    const keyboardWillChangeSubscription = Platform.OS === 'ios'
      ? Keyboard.addListener('keyboardWillChangeFrame', handleIosKeyboardChangeFrame)
      : null;
    const keyboardWillHideSubscription = Platform.OS === 'ios'
      ? Keyboard.addListener('keyboardWillHide', handleKeyboardHide)
      : null;
    const keyboardShowSubscription = Keyboard.addListener('keyboardDidShow', handleKeyboardShow);
    const keyboardHideSubscription = Keyboard.addListener('keyboardDidHide', handleKeyboardHide);

    return () => {
      clearScheduledDetailsScroll();
      keyboardWillShowSubscription?.remove();
      keyboardWillChangeSubscription?.remove();
      keyboardWillHideSubscription?.remove();
      keyboardShowSubscription.remove();
      keyboardHideSubscription.remove();
    };
  }, [clearScheduledDetailsScroll, handleIosKeyboardChangeFrame, handleKeyboardHide, handleKeyboardShow]);

  // Track viewport height, scroll offset, Details box geometry, and Details focus state.
  // Re-scroll when the viewport shrinks during AndroidKeyboardInsetHost / iOS KAV transitions.
  const handleContactScrollLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    const prevHeight = scrollViewportHeightRef.current;
    scrollViewportHeightRef.current = nextHeight;

    if (detailsFocusedRef.current && nextHeight > 0 && prevHeight > 0 && nextHeight < prevHeight) {
      requestAnimationFrame(() => {
        scrollDetailsAboveKeyboard(true);
      });
    }
  }, [scrollDetailsAboveKeyboard]);

  const handleContactScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    contactScrollYRef.current = event.nativeEvent.contentOffset.y;
  }, []);

  const handleDetailsCardLayout = useCallback((event: LayoutChangeEvent) => {
    const { height, y } = event.nativeEvent.layout;
    detailsCardLayoutRef.current = { y, height };
  }, []);

  const handleDetailsLayout = useCallback((event: LayoutChangeEvent) => {
    const { height, y } = event.nativeEvent.layout;
    detailsLayoutRef.current = { y, height };
  }, []);

  const handleDetailsFocus = useCallback(() => {
    detailsFocusedRef.current = true;
    setDetailsFocused(true);
    scheduleDetailsScrollAboveKeyboard();
  }, [scheduleDetailsScrollAboveKeyboard]);

  const handleDetailsBlur = useCallback(() => {
    detailsFocusedRef.current = false;
    setDetailsFocused(false);
    clearScheduledDetailsScroll();
  }, [clearScheduledDetailsScroll]);

  return (
    <Screen noBottomInset style={styles.contactScreen}>
      {/* Clean symmetric top navigation header with centered title */}
      <View
        style={[
          styles.contactPageHeader,
          {
            paddingTop: Math.max(insetsTop, 0) + 6,
            paddingLeft: 12 + insetsLeft,
            paddingRight: 12 + insetsRight,
          },
        ]}
      >
        <View style={styles.contactHeaderSide}>
          <FastPressable
            onPress={onClose}
            activateOnPressIn
            activateOnTouchStart
            unstable_pressDelay={0}
            latencyLabel="about.contact.back"
            hitSlop={12}
            style={({ pressed }) => [styles.contactBackButton, pressed && styles.contactBackButtonPressed]}
            accessibilityRole="button"
            accessibilityLabel="Back to About"
          >
            <Ionicons
              name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
              size={Platform.OS === 'ios' ? 24 : 21}
              color={iconColor}
            />
          </FastPressable>
        </View>
        <Text style={styles.contactPageTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
          {resolvedScreenTitle}
        </Text>
        <View style={styles.contactHeaderSide} />
      </View>

      {/* Scrollable inset-grouped form body wrapped in iOS keyboard avoidance plus sticky bottom SEND footer */}
      <KeyboardAvoidingView
        style={styles.contactKeyboardAvoider}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        enabled={Platform.OS === 'ios'}
      >
        <View ref={contactScrollViewportRef} style={styles.contactPageBody}>
          <ScrollView
            ref={contactScrollRef}
            canCancelContentTouches={Platform.OS === 'ios'}
            nestedScrollEnabled
            style={[styles.contactFormScroll, { paddingLeft: insetsLeft, paddingRight: insetsRight }]}
            contentContainerStyle={styles.contactFormContent}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            onLayout={handleContactScrollLayout}
            onScroll={handleContactScroll}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
          >
            {/* Card 1: Executive header + clean full-width request context rows */}
            <View style={styles.contactHeroCard}>
              <View style={styles.contactHeroTopRow}>
                <View
                  style={[
                    styles.contactHeroIconTile,
                    categoryLocked ? styles.contactHeroIconTileDanger : styles.contactHeroIconTileAccent,
                  ]}
                >
                  <SettingsVectorIcon name={heroIconKey} size={22} color={heroIconColor} />
                </View>
                <View style={styles.contactHeroCopy}>
                  {heroTitleAccentMatch ? (
                    <Text style={styles.contactHeroTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>
                      {heroTitleAccentMatch[1]}
                      <Text style={styles.contactHeroTitleAccent}>{heroTitleAccentMatch[2]}</Text>
                      {heroTitleAccentMatch[3]}
                    </Text>
                  ) : (
                    <Text style={styles.contactHeroTitle} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>
                      {resolvedHeroTitle}
                    </Text>
                  )}
                  <Text style={styles.contactHeroText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
                    {resolvedHeroText}
                  </Text>
                </View>
              </View>

              <View style={styles.summaryRows}>
                <View style={styles.summaryMetaRow}>
                  <Text style={styles.summaryMetaLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {t('Account Login')}
                  </Text>
                  <Text style={[styles.summaryMetaValue, styles.summaryMetaValueTabular]} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}>
                    {resolvedAccountLogin}
                  </Text>
                </View>
                <View style={styles.summaryMetaDivider} />
                <View style={styles.summaryMetaRow}>
                  <Text style={styles.summaryMetaLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {t('Server')}
                  </Text>
                  <Text style={styles.summaryMetaValue} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {resolvedServerName}
                  </Text>
                </View>
                <View style={styles.summaryMetaDivider} />
                <View style={styles.summaryMetaRow}>
                  <Text style={styles.summaryMetaLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {t('Send To')}
                  </Text>
                  <Text style={styles.summaryMetaValue} numberOfLines={1} ellipsizeMode="middle" maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {recipientEmail}
                  </Text>
                </View>
                <View style={styles.summaryMetaDivider} />
                <View style={[styles.summaryMetaRow, styles.summaryMetaRowLast]}>
                  <Text style={styles.summaryMetaLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {t('App & Platform')}
                  </Text>
                  <Text style={[styles.summaryMetaValue, styles.summaryMetaValueTabular]} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}>
                    {resolvedAppSummary}
                  </Text>
                </View>
              </View>
            </View>

            {/* Card 2: Cohesive Request Form (BugReport-grade transparent bordered inputs + explicit Category field) */}
            <View style={styles.contactFormCard}>
              <LineTextInput
                label="Your Name"
                value={name}
                onChangeText={onChangeName}
                placeholder="Enter your full name"
                keyboardType="default"
                placeholderColor={placeholderColor}
                required
                interactive={inputsInteractive}
                inputRef={(node) => { contactInputRefs.current.name = node; }}
                onRequestInteractive={() => promoteContactInputAndFocus('name')}
                styles={styles}
              />

              <LineTextInput
                label="Your Email"
                value={email}
                onChangeText={onChangeEmail}
                placeholder="Enter your email address"
                keyboardType="email-address"
                placeholderColor={placeholderColor}
                error={emailError}
                required
                interactive={inputsInteractive}
                inputRef={(node) => { contactInputRefs.current.email = node; }}
                onRequestInteractive={() => promoteContactInputAndFocus('email')}
                styles={styles}
              />

              {/* Explicit Category field (clean locked row in deletion mode, interactive selector otherwise) */}
              <View style={styles.formField}>
                <Text style={styles.formFieldLabel}>{t('Category')}</Text>
                <FastPressable
                  onPress={categoryLocked ? undefined : onOpenCategorySheet}
                  activateOnPressIn={Platform.OS !== 'ios'}
                  disabled={categoryLocked}
                  latencyLabel="about.contact.category.open"
                  style={({ pressed }) => [
                    styles.categorySelectCard,
                    categoryLocked && styles.categorySelectCardLocked,
                    pressed && !categoryLocked && styles.contactLinePressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Select category"
                  accessibilityState={{ disabled: categoryLocked }}
                >
                  <View style={styles.categorySelectLeft}>
                    <Text style={styles.categorySelectValue} numberOfLines={1}>
                      {selectedCategory ? t(selectedCategory.label) : t('Select Category')}
                    </Text>
                  </View>
                  {categoryLocked ? (
                    <Ionicons name="lock-closed-outline" size={15} color={categoryChevronColor} />
                  ) : (
                    <Ionicons name="chevron-down" size={18} color={categoryChevronColor} />
                  )}
                </FastPressable>
                {categorySheetOpen && !categoryLocked ? (
                  <ContactCategoryDropdown
                    selectedCategory={selectedCategory}
                    onSelect={onSelectCategory}
                    onClose={onCloseCategorySheet}
                    checkColor={categoryCheckColor}
                    styles={styles}
                  />
                ) : null}
              </View>

              <LineTextInput
                label="Title"
                value={title}
                onChangeText={onChangeTitle}
                placeholder="Short summary"
                keyboardType="default"
                placeholderColor={placeholderColor}
                required
                isLast
                interactive={inputsInteractive}
                inputRef={(node) => { contactInputRefs.current.title = node; }}
                onRequestInteractive={() => promoteContactInputAndFocus('title')}
                hasPresetTrigger={Boolean(titlePresets && titlePresets.length > 0)}
                presetsOpen={titleDropdownOpen}
                onTogglePresets={() => {
                  Keyboard.dismiss();
                  setTitleDropdownOpen((open) => !open);
                }}
                presetCheckColor={categoryCheckColor}
                presetChevronColor={categoryChevronColor}
                styles={styles}
              />
            </View>

            {/* Card 3: Dedicated borderless Details section */}
            <View
              ref={detailsCardRef}
              collapsable={false}
              style={styles.contactDetailsCard}
              onLayout={handleDetailsCardLayout}
            >
              <View ref={detailsFieldRef} style={styles.formField} onLayout={handleDetailsLayout}>
                <View style={styles.detailsSectionHeader}>
                  <View style={styles.detailsLabelLeft}>
                    <Text style={[styles.contactSectionOverline, detailsFocused && styles.formFieldLabelFocused]}>
                      {t('Details')}
                    </Text>
                  </View>
                </View>
                {inputsInteractive ? (
                  <TextInput
                    ref={(node) => { contactInputRefs.current.details = node; }}
                    value={message}
                    onChangeText={onChangeMessage}
                    placeholder={resolvedDetailsPlaceholder}
                    placeholderTextColor={placeholderColor}
                    underlineColorAndroid="transparent"
                    style={styles.problemInput}
                    multiline
                    scrollEnabled
                    blurOnSubmit={false}
                    textAlignVertical="top"
                    onFocus={handleDetailsFocus}
                    onBlur={handleDetailsBlur}
                  />
                ) : (
                  <FastPressable
                    onPress={() => promoteContactInputAndFocus('details')}
                    latencyLabel="about.contact.details.focus"
                    style={styles.problemInput}
                    accessibilityRole="button"
                    accessibilityLabel={t('Details')}
                  >
                    <Text
                      style={{
                        color: message ? styles.problemInput.color : placeholderColor,
                        fontSize: styles.problemInput.fontSize,
                        lineHeight: styles.problemInput.lineHeight,
                        fontWeight: styles.problemInput.fontWeight,
                      }}
                    >
                      {message || resolvedDetailsPlaceholder}
                    </Text>
                  </FastPressable>
                )}
              </View>
            </View>

            {/* Card 4: Consent & Privacy */}
            <View style={styles.consentSection}>
              <FastPressable
                onPress={onToggleConsent}
                latencyLabel="about.contact.consent"
                style={({ pressed }) => [styles.consentBlock, pressed && styles.contactLinePressed]}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: consentAccepted }}
                accessibilityLabel="Agree to personal data processing"
              >
                <View style={[styles.checkbox, consentAccepted && styles.checkboxChecked]}>
                  {consentAccepted ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                </View>
                <Text style={styles.consentText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
                  {t('I agree to the processing of my personal data by RTX5 for request handling purposes.')}
                </Text>
              </FastPressable>

              <FastPressable
                onPress={onOpenPrivacyPolicy}
                latencyLabel="about.contact.privacy"
                style={({ pressed }) => [styles.privacyRow, pressed && styles.privacyRowPressed]}
                accessibilityRole="link"
                accessibilityLabel="Privacy Policy"
              >
                <Text style={styles.privacyText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                  {t('Please have a look at our')}
                </Text>
                <Text style={styles.privacyLink} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                  {t('Privacy Policy')}
                </Text>
                <Ionicons name="open-outline" size={13} color={categoryCheckColor} />
              </FastPressable>
            </View>
          </ScrollView>
        </View>

        {/* Bottom sticky action footer with full-width primary button */}
        <View
          style={[
            styles.contactPageFooter,
            {
              paddingBottom: keyboardVisible ? 10 : Math.max(insetsBottom, 8) + 6,
              paddingLeft: 13 + insetsLeft,
              paddingRight: 13 + insetsRight,
            },
          ]}
        >
          <FastPressable
            onPress={canSend ? onSend : undefined}
            disabled={!canSend}
            latencyLabel="about.contact.send"
            style={({ pressed }) => [
              styles.contactSendButton,
              { height: undefined, minHeight: 52, paddingVertical: 13 },
              canSend && (categoryLocked ? styles.contactSendButtonDestructive : styles.contactSendButtonEnabled),
              canSend && pressed && styles.contactSendButtonPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={resolvedSendAccessibilityLabel}
            accessibilityState={{ disabled: !canSend }}
          >
            <Ionicons
              name="paper-plane-outline"
              size={17}
              color={canSend ? '#FFFFFF' : (isDark ? GDark.textDimmed : '#94A3B8')}
            />
            <Text
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
              style={[styles.contactSendText, canSend && styles.contactSendTextEnabled]}
            >
              {t('SEND')}
            </Text>
          </FastPressable>
        </View>
      </KeyboardAvoidingView>

      {/* Smooth native-driver animated bottom sheet for selecting a valid Account Deletion Title */}
      {titlePresets && titlePresets.length > 0 ? (
        <TitlePresetBottomSheet
          visible={titleDropdownOpen}
          selectedTitle={title}
          presets={titlePresets}
          insetsBottom={insetsBottom}
          insetsLeft={insetsLeft}
          insetsRight={insetsRight}
          checkColor={categoryCheckColor}
          closeIconColor={iconColor}
          onSelect={(preset) => {
            onChangeTitle(preset);
            setTitleDropdownOpen(false);
          }}
          onClose={() => setTitleDropdownOpen(false)}
          styles={styles}
        />
      ) : null}

    </Screen>
  );
}

// Smooth 60fps native-driver bottom sheet for choosing a valid Account Deletion request title.
function TitlePresetBottomSheet({
  visible,
  selectedTitle,
  presets,
  insetsBottom,
  insetsLeft,
  insetsRight,
  checkColor,
  closeIconColor,
  onSelect,
  onClose,
  styles,
}: {
  visible: boolean;
  selectedTitle: string;
  presets: readonly AccountDeletionTitlePreset[];
  insetsBottom: number;
  insetsLeft: number;
  insetsRight: number;
  checkColor: string;
  closeIconColor: string;
  onSelect: (presetTitle: string) => void;
  onClose: () => void;
  styles: AboutStyles;
}) {
  const { t } = useTranslation();
  const [mounted, setMounted] = useState(visible);
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.stopAnimation();
      Animated.timing(progress, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
      return;
    }

    if (!mounted) return;
    progress.stopAnimation();
    Animated.timing(progress, {
      toValue: 0,
      duration: 180,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setMounted(false);
      }
    });
  }, [mounted, progress, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose, visible]);

  if (!mounted) {
    return null;
  }

  const sheetTranslateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [340, 0],
  });

  return (
    <View style={styles.titleSheetOverlay} pointerEvents={visible ? 'auto' : 'none'}>
      <Animated.View style={[styles.titleSheetBackdrop, { opacity: progress }]}>
        <FastPressable
          style={StyleSheet.absoluteFillObject}
          onPress={onClose}
          latencyLabel="about.contact.title.sheet.backdrop"
          accessibilityRole="button"
          accessibilityLabel={t('Close')}
        />
      </Animated.View>

      <Animated.View
        testID="account-deletion-title-sheet"
        style={[
          styles.titleSheetCard,
          {
            paddingBottom: Math.max(insetsBottom, 16) + 8,
            paddingLeft: insetsLeft,
            paddingRight: insetsRight,
            transform: [{ translateY: sheetTranslateY }],
          },
        ]}
      >
        <View style={styles.titleSheetHandle} />
        <View style={styles.titleSheetHeader}>
          <Text
            style={styles.titleSheetHeading}
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
          >
            {t('Select Request Title')}
          </Text>
          <FastPressable
            onPress={onClose}
            activateOnPressIn={Platform.OS !== 'ios'}
            hitSlop={8}
            latencyLabel="about.contact.title.sheet.close"
            style={({ pressed }) => [styles.titleSheetCloseBtn, pressed && styles.contactBackButtonPressed]}
            accessibilityRole="button"
            accessibilityLabel={t('Close')}
          >
            <Ionicons name="close" size={20} color={closeIconColor} />
          </FastPressable>
        </View>

        <ScrollView
          style={styles.titleSheetScroll}
          contentContainerStyle={styles.titleSheetList}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          showsVerticalScrollIndicator={false}
        >
          {presets.map((option, index) => {
            const selected = selectedTitle.trim() === option.title;
            const isLast = index === presets.length - 1;
            return (
              <FastPressable
                key={option.title}
                onPress={() => onSelect(option.title)}
                latencyLabel={`about.contact.title.preset.${index}`}
                style={({ pressed }) => [
                  styles.titleSheetRow,
                  selected && styles.titleSheetRowSelected,
                  isLast && styles.inlineCategoryOptionLast,
                  pressed && styles.contactLinePressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text
                  style={[styles.titleSheetRowTitle, selected && styles.titleSheetRowTitleSelected]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                >
                  {t(option.title)}
                </Text>
                <View style={styles.titleSheetCheckSlot}>
                  {selected ? <Ionicons name="checkmark-circle" size={17} color={checkColor} /> : null}
                </View>
              </FastPressable>
            );
          })}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

// Reusable single-line text input matching BugReportScreen's transparent bordered input style,
// with an optional trigger button to open the smooth Title preset bottom sheet.
function LineTextInput({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  placeholderColor,
  error,
  required = false,
  isLast = false,
  interactive = true,
  inputRef,
  onRequestInteractive,
  hasPresetTrigger = false,
  presetsOpen = false,
  onTogglePresets,
  presetCheckColor,
  presetChevronColor,
  styles,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType: 'default' | 'email-address';
  placeholderColor: string;
  error?: string;
  required?: boolean;
  isLast?: boolean;
  interactive?: boolean;
  inputRef?: (node: TextInput | null) => void;
  onRequestInteractive?: () => void;
  hasPresetTrigger?: boolean;
  presetsOpen?: boolean;
  onTogglePresets?: () => void;
  presetCheckColor?: string;
  presetChevronColor?: string;
  styles: AboutStyles;
}) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);
  const hasError = Boolean(error);
  const showTrigger = Boolean(hasPresetTrigger && onTogglePresets);

  return (
    <View style={[styles.formField, isLast && styles.formFieldLast]}>
      <View style={styles.fieldLabelRow}>
        <Text style={styles.formFieldLabel}>{t(label)}</Text>
        {required ? <Text style={styles.requiredMark}>*</Text> : null}
      </View>
      <View
        style={[
          styles.textFieldCard,
          hasError && styles.textFieldCardError,
          showTrigger && styles.textFieldCardRow,
          !hasError && (focused || presetsOpen) && styles.textFieldCardFocused,
        ]}
      >
        {interactive ? (
          <TextInput
            ref={inputRef}
            value={value}
            onChangeText={onChangeText}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={t(placeholder)}
            placeholderTextColor={placeholderColor}
            underlineColorAndroid="transparent"
            keyboardType={keyboardType}
            autoCapitalize={keyboardType === 'email-address' ? 'none' : 'sentences'}
            autoCorrect={keyboardType === 'email-address' ? false : undefined}
            style={[styles.lineInput, showTrigger && styles.lineInputFlex]}
          />
        ) : (
          <FastPressable
            onPress={onRequestInteractive}
            latencyLabel={`about.contact.${label}.focus`}
            style={[styles.lineInput, showTrigger && styles.lineInputFlex, { justifyContent: 'center' }]}
            accessibilityRole="button"
            accessibilityLabel={t(label)}
          >
            <Text
              numberOfLines={1}
              style={{
                color: value ? styles.lineInput.color : placeholderColor,
                fontSize: styles.lineInput.fontSize,
                fontWeight: styles.lineInput.fontWeight,
              }}
            >
              {value || t(placeholder)}
            </Text>
          </FastPressable>
        )}
        {showTrigger ? (
          <FastPressable
            testID="account-deletion-title-dropdown-toggle"
            onPress={onTogglePresets}
            activateOnPressIn={Platform.OS !== 'ios'}
            hitSlop={8}
            latencyLabel="about.contact.title.presets.toggle"
            style={styles.fieldDropdownTrigger}
            accessibilityRole="button"
            accessibilityLabel={t('Select Title')}
            accessibilityState={{ expanded: presetsOpen }}
          >
            <Ionicons
              name={presetsOpen ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={presetsOpen ? (presetCheckColor ?? '#2563EB') : (presetChevronColor ?? '#7B7B7B')}
            />
          </FastPressable>
        ) : null}
      </View>
      {hasError ? (
        <View style={styles.errorInlineRow}>
          <Ionicons name="alert-circle-outline" size={14} color={styles.formFieldError.color} />
          <Text style={styles.formFieldError}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}

// Inline dropdown list shown under the Category field when the user can choose
// a developer-support topic (disabled/locked during Account Deletion).
function ContactCategoryDropdown({
  selectedCategory,
  onSelect,
  onClose,
  checkColor,
  styles,
}: {
  selectedCategory: AboutContactCategory | null;
  onSelect: (category: AboutContactCategory) => void;
  onClose: () => void;
  checkColor: string;
  styles: AboutStyles;
}) {
  return (
    <View style={styles.inlineCategoryDropdown}>
      <CategoryDropdownRow
        label="Select Category"
        selected={selectedCategory === null}
        onPress={onClose}
        checkColor={checkColor}
        styles={styles}
      />
      {ABOUT_CONTACT_CATEGORIES.map((category) => (
        <CategoryDropdownRow
          key={category.id}
          label={category.label}
          selected={category.id === selectedCategory?.id}
          onPress={() => onSelect(category)}
          checkColor={checkColor}
          styles={styles}
        />
      ))}
    </View>
  );
}

// One selectable row inside `ContactCategoryDropdown`, showing a blue checkmark
// when it matches the currently selected category.
function CategoryDropdownRow({
  label,
  selected,
  onPress,
  checkColor,
  styles,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  checkColor: string;
  styles: AboutStyles;
}) {
  const { t } = useTranslation();

  return (
    <FastPressable
      onPress={onPress}
      latencyLabel={`about.contact.category.${label}`}
      style={({ pressed }) => [styles.inlineCategoryOption, pressed && styles.contactLinePressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
    >
      <Text style={[styles.inlineCategoryText, selected && styles.inlineCategoryTextSelected]} numberOfLines={1}>
        {t(label)}
      </Text>
      {selected ? <Ionicons name="checkmark-circle" size={18} color={checkColor} /> : null}
    </FastPressable>
  );
}
