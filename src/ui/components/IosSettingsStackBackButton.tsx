import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import React, { memo, useCallback } from 'react';
import { Platform, type StyleProp, type ViewStyle } from 'react-native';

import { useTranslation } from '../../i18n/useTranslation';
import { safeRouterBack } from '../../utils/navigation';
import { FastPressable } from './FastPressable';

type IosSettingsStackBackButtonProps = Readonly<{
  color: string;
  latencyLabel: string;
  style?: StyleProp<ViewStyle>;
  fallbackHref?: string;
}>;

/**
 * Native-style iOS chevron-back button shown on dual-entry screens (About, Help,
 * Journal, Economic Calendar, User Guide) when pushed onto Apple's UINavigationController
 * stack from Settings or About. Tapping pops immediately via `safeRouterBack` so UIKit
 * drives the 120fps slide-out animation on Frame 0.
 */
export const IosSettingsStackBackButton = memo(function IosSettingsStackBackButton({
  color,
  latencyLabel,
  style,
  fallbackHref = '/(tabs)/settings',
}: IosSettingsStackBackButtonProps) {
  const router = useRouter();
  const { t } = useTranslation();

  const handleBack = useCallback(() => {
    safeRouterBack(router, fallbackHref);
  }, [fallbackHref, router]);

  return (
    <FastPressable
      onPress={handleBack}
      activateOnPressIn
      unstable_pressDelay={0}
      hitSlop={14}
      style={style}
      latencyLabel={latencyLabel}
      accessibilityRole="button"
      accessibilityLabel={t('Back')}
    >
      <Ionicons
        name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
        size={Platform.OS === 'ios' ? 26 : 24}
        color={color}
      />
    </FastPressable>
  );
});
