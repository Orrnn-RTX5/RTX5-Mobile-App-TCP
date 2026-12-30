// =============================================================================
// FILE: src/features/auth/InvestorReadOnlyLoginModal.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the confirmation popup when a trader logs in using an Investor
// (read-only) password before committing the read-only session. The user can
// either go back to enter their Master Password ("No, Use Master Password")
// or explicitly proceed into Read-Only mode ("Yes, Log in (Read-Only)").
//
// PLATFORM & PERFORMANCE SAFETY:
// - Uses pure React Native Core `Animated` (`useNativeDriver: true`,
//   `needsOffscreenAlphaCompositing={false}`) with zero Reanimated worklets so
//   legacy Android Build #102 stays 100% crash-safe and iOS 60/120Hz ProMotion
//   runs smoothly without jank.
// - Supports `inline={true}` when rendered inside an already-open native
//   `<Modal>` (such as `GuestFlowHost`), avoiding UIKit stacked-Modal freezes
//   on iOS while still handling Android hardware Back cleanly.
// =============================================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import {
  formatInvestorLoginAccountSubtitle,
  type InvestorReadOnlyLoginDecision,
  type InvestorReadOnlyLoginPrompt,
} from './investorReadOnlyLoginModel';

export {
  formatInvestorLoginAccountSubtitle,
  type InvestorReadOnlyLoginDecision,
  type InvestorReadOnlyLoginPrompt,
};

const ENTER_DURATION_MS = 200;

/**
 * Promise-based controller hook that pauses an in-flight login attempt when
 * the server returns an investor (read-only) session until the user confirms
 * or chooses to enter their Master Password instead.
 */
export function useInvestorReadOnlyLoginConfirm() {
  const [prompt, setPrompt] = useState<InvestorReadOnlyLoginPrompt | null>(null);
  const resolverRef = useRef<((decision: InvestorReadOnlyLoginDecision) => void) | null>(null);

  const settle = useCallback((decision: InvestorReadOnlyLoginDecision) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setPrompt(null);
    resolve?.(decision);
  }, []);

  const confirm = useCallback(
    (
      nextPrompt: InvestorReadOnlyLoginPrompt,
      signal?: AbortSignal,
    ): Promise<InvestorReadOnlyLoginDecision> => {
      if (resolverRef.current) {
        const previousResolve = resolverRef.current;
        resolverRef.current = null;
        previousResolve('dismiss');
      }

      if (signal?.aborted) {
        setPrompt(null);
        return Promise.resolve('dismiss');
      }

      return new Promise<InvestorReadOnlyLoginDecision>((resolve) => {
        let onAbort: (() => void) | null = null;
        const finish = (decision: InvestorReadOnlyLoginDecision) => {
          if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
            onAbort = null;
          }
          resolve(decision);
        };

        resolverRef.current = finish;

        if (signal) {
          onAbort = () => {
            if (resolverRef.current === finish) {
              resolverRef.current = null;
              setPrompt(null);
              finish('dismiss');
            }
          };
          signal.addEventListener('abort', onAbort, { once: true });
        }

        setPrompt(nextPrompt);
      });
    },
    [],
  );

  const handleDismiss = useCallback(() => settle('dismiss'), [settle]);
  const handleUseMasterPassword = useCallback(() => settle('use-master'), [settle]);
  const handleConfirmReadOnly = useCallback(() => settle('confirm'), [settle]);

  useEffect(() => () => {
    if (resolverRef.current) {
      const resolve = resolverRef.current;
      resolverRef.current = null;
      resolve('dismiss');
    }
  }, []);

  return {
    prompt,
    isOpen: prompt !== null,
    confirm,
    cancel: handleDismiss,
    handleDismiss,
    handleUseMasterPassword,
    handleConfirmReadOnly,
  };
}

export type InvestorReadOnlyLoginModalProps = Readonly<{
  visible: boolean;
  accountLogin: string;
  brokerName: string;
  /**
   * When true, renders as an absolute-fill overlay inside the caller's existing
   * native `<Modal>` (e.g. `GuestFlowHost`), avoiding UIKit stacked-Modal bugs on iOS.
   */
  inline?: boolean;
  onUseMasterPassword: () => void;
  onConfirmReadOnly: () => void;
  onDismiss: () => void;
}>;

const InvestorReadOnlyLoginModalBody = memo(function InvestorReadOnlyLoginModalBody({
  accountLogin,
  brokerName,
  onUseMasterPassword,
  onConfirmReadOnly,
  onDismiss,
}: Omit<InvestorReadOnlyLoginModalProps, 'visible' | 'inline'>) {
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();

  const enterAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let cancelled = false;
    enterAnim.setValue(0);
    const anim = Animated.timing(enterAnim, {
      toValue: 1,
      duration: ENTER_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (!cancelled && !finished) {
        enterAnim.setValue(1);
      }
    });
    return () => {
      cancelled = true;
      anim.stop();
    };
  }, [enterAnim]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onDismiss();
      return true;
    });
    return () => subscription.remove();
  }, [onDismiss]);

  const cardAnimatedStyle = useMemo(
    () => ({
      opacity: enterAnim,
      transform: [
        {
          scale: enterAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [0.96, 1],
          }),
        },
        {
          translateY: enterAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [8, 0],
          }),
        },
      ],
    }),
    [enterAnim],
  );

  const subtitle = formatInvestorLoginAccountSubtitle(accountLogin, brokerName);
  const stackButtons = windowWidth < 330 || fontScale >= 1.45;
  const dialogMaxHeight = Math.max(220, windowHeight - insets.top - insets.bottom - 36);

  const palette = useMemo(
    () =>
      isDark
        ? {
            scrim: 'rgba(0, 0, 0, 0.65)',
            cardBg: '#1C1D20',
            cardBorder: 'rgba(255, 255, 255, 0.14)',
            divider: 'rgba(255, 255, 255, 0.10)',
            title: '#F4F4F5',
            subtitle: '#9CA3AF',
            body: '#A1A1AA',
            icon: '#A1A1AA',
            closePressed: 'rgba(255, 255, 255, 0.08)',
            secondaryBg: '#26272B',
            secondaryBgPressed: '#32343A',
            secondaryBorder: 'rgba(255, 255, 255, 0.22)',
            secondaryText: '#F4F4F5',
            primaryBg: '#3B82F6',
            primaryBgPressed: '#2563EB',
            primaryText: '#FFFFFF',
          }
        : {
            scrim: 'rgba(15, 23, 42, 0.45)',
            cardBg: '#FFFFFF',
            cardBorder: 'rgba(15, 23, 42, 0.12)',
            divider: 'rgba(15, 23, 42, 0.10)',
            title: '#0F172A',
            subtitle: '#64748B',
            body: '#475569',
            icon: '#64748B',
            closePressed: 'rgba(15, 23, 42, 0.06)',
            secondaryBg: '#F8FAFC',
            secondaryBgPressed: '#E2E8F0',
            secondaryBorder: 'rgba(15, 23, 42, 0.18)',
            secondaryText: '#0F172A',
            primaryBg: '#2563EB',
            primaryBgPressed: '#1D4ED8',
            primaryText: '#FFFFFF',
          },
    [isDark],
  );

  return (
    <View
      testID="investor-readonly-login-modal"
      style={[
        styles.root,
        {
          paddingTop: Math.max(16, insets.top + 12),
          paddingBottom: Math.max(16, insets.bottom + 12),
          paddingLeft: Math.max(16, insets.left + 14),
          paddingRight: Math.max(16, insets.right + 14),
        },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        style={[
          StyleSheet.absoluteFillObject,
          { backgroundColor: palette.scrim, opacity: enterAnim },
        ]}
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Close')}
        style={StyleSheet.absoluteFillObject}
        onPress={onDismiss}
        unstable_pressDelay={0}
      />

      <Animated.View
        accessibilityViewIsModal
        onAccessibilityEscape={onDismiss}
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        style={[
          styles.card,
          {
            maxHeight: dialogMaxHeight,
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
          },
          cardAnimatedStyle,
        ]}
      >
        {/* Header: lock icon, title, account/broker subtitle, and close X button */}
        <View style={styles.header}>
          <View style={styles.headerIconWrap}>
            <Ionicons name="lock-closed-outline" size={19} color={palette.icon} />
          </View>
          <View style={styles.headerTextWrap}>
            <Text
              accessibilityRole="header"
              style={[styles.headerTitle, { color: palette.title }]}
            >
              {t('Read-Only Login (Investor Password)')}
            </Text>
            {subtitle ? (
              <Text
                style={[styles.headerSubtitle, { color: palette.subtitle }]}
                numberOfLines={1}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Close')}
            testID="investor-login-close"
            hitSlop={10}
            unstable_pressDelay={0}
            onPress={onDismiss}
            style={({ pressed }) => [
              styles.closeButton,
              pressed && { backgroundColor: palette.closePressed },
            ]}
          >
            <Ionicons name="close" size={19} color={palette.icon} />
          </Pressable>
        </View>

        <View style={[styles.fullDivider, { backgroundColor: palette.divider }]} />

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
        >
          <Text style={[styles.leadText, { color: palette.title }]}>
            {t('You entered an Investor Password (Read-Only).')}
          </Text>

          <Text style={[styles.bodyText, { color: palette.body }]}>
            {t(
              'Trading is disabled with this password. You can view charts, open positions, and history, but you cannot place, edit, or close any trades.',
            )}
          </Text>

          <Text style={[styles.bodyText, styles.bodyParagraphGap, { color: palette.body }]}>
            {t('To place trades, please log in using your Master Password.')}
          </Text>

          <View style={[styles.insetDivider, { backgroundColor: palette.divider }]} />

          <Text style={[styles.confirmQuestion, { color: palette.title }]}>
            {t('Are you sure you want to log in with the Investor Password?')}
          </Text>

          <View style={[styles.actionsRow, stackButtons && styles.actionsRowStacked]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('No, Use Master Password')}
              testID="investor-login-use-master"
              unstable_pressDelay={0}
              onPress={onUseMasterPassword}
              style={({ pressed }) => [
                styles.actionButton,
                styles.secondaryButton,
                stackButtons && styles.actionButtonStacked,
                {
                  backgroundColor: pressed ? palette.secondaryBgPressed : palette.secondaryBg,
                  borderColor: palette.secondaryBorder,
                },
              ]}
            >
              <Text
                style={[styles.actionButtonText, { color: palette.secondaryText }]}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                {t('No, Use Master Password')}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Yes, Log in (Read-Only)')}
              testID="investor-login-confirm-readonly"
              unstable_pressDelay={0}
              onPress={onConfirmReadOnly}
              style={({ pressed }) => [
                styles.actionButton,
                styles.primaryButton,
                stackButtons && styles.actionButtonStacked,
                {
                  backgroundColor: pressed ? palette.primaryBgPressed : palette.primaryBg,
                },
              ]}
            >
              <Text
                style={[styles.actionButtonText, { color: palette.primaryText }]}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                {t('Yes, Log in (Read-Only)')}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </Animated.View>
    </View>
  );
});

export const InvestorReadOnlyLoginModal = memo(function InvestorReadOnlyLoginModal({
  visible,
  accountLogin,
  brokerName,
  inline = false,
  onUseMasterPassword,
  onConfirmReadOnly,
  onDismiss,
}: InvestorReadOnlyLoginModalProps) {
  if (!visible) {
    return null;
  }

  const body = (
    <InvestorReadOnlyLoginModalBody
      accountLogin={accountLogin}
      brokerName={brokerName}
      onUseMasterPassword={onUseMasterPassword}
      onConfirmReadOnly={onConfirmReadOnly}
      onDismiss={onDismiss}
    />
  );

  if (inline) {
    return (
      <View style={styles.inlineOverlayRoot} pointerEvents="box-none">
        {body}
      </View>
    );
  }

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType="none"
      onRequestClose={onDismiss}
    >
      {body}
    </Modal>
  );
});

const styles = StyleSheet.create({
  inlineOverlayRoot: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 999,
    elevation: 40,
  },
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOpacity: 0.28,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 10 },
      },
      android: {
        elevation: 16,
      },
      default: {},
    }),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    gap: 10,
  },
  headerIconWrap: {
    marginTop: 1,
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    lineHeight: 21,
  },
  headerSubtitle: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    lineHeight: 18,
    marginTop: 4,
  },
  closeButton: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -4,
    marginRight: -6,
  },
  fullDivider: {
    height: StyleSheet.hairlineWidth > 0 ? Math.max(1, StyleSheet.hairlineWidth) : 1,
    width: '100%',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 18,
  },
  leadText: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    lineHeight: 21,
  },
  bodyText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    lineHeight: 20,
    marginTop: 12,
  },
  bodyParagraphGap: {
    marginTop: 10,
  },
  insetDivider: {
    height: 1,
    marginVertical: 16,
  },
  confirmQuestion: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    lineHeight: 20,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    marginTop: 16,
  },
  actionsRowStacked: {
    flexDirection: 'column',
  },
  actionButton: {
    flex: 1,
    minHeight: 42,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonStacked: {
    flex: 0,
    width: '100%',
  },
  secondaryButton: {
    borderWidth: 1,
  },
  primaryButton: {
    borderWidth: 0,
  },
  actionButtonText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    textAlign: 'center',
    lineHeight: 18,
  },
});
