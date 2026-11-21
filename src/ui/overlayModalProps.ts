// =============================================================================
// FILE: src/ui/overlayModalProps.ts
//
// What this file does in the UI (in simple words):
// Defines shared React Native `<Modal {...OVERLAY_MODAL_PROPS}>` props used by
// full-screen dialog overlays across the app (such as `CertificationDialog`,
// `LogoutConfirmation`, `ChartColorsScreen`, `IndicatorConfigScreen`,
// `QuotesScreen`, and `HelpQuestionForm`) so modal backdrops cover the entire
// screen edge-to-edge (behind the top status bar and bottom navigation bar)
// with GPU-accelerated rendering and no layout jump.
// =============================================================================

import type { ModalProps } from 'react-native';

// Allows modals to rotate smoothly across all iPhone and iPad orientations (portrait + landscape)
// matching `app.json` ("orientation": "default", "ios.supportsTablet": true).
export const MODAL_SUPPORTED_ORIENTATIONS: NonNullable<ModalProps['supportedOrientations']> = [
  'portrait',
  'portrait-upside-down',
  'landscape',
  'landscape-left',
  'landscape-right',
];

// Shared React Native `<Modal {...OVERLAY_MODAL_PROPS}>` configuration that ensures
// full-screen dialog overlays and translucent backdrops render edge-to-edge without flicker.
export const OVERLAY_MODAL_PROPS: Pick<
  ModalProps,
  | 'hardwareAccelerated'
  | 'navigationBarTranslucent'
  | 'presentationStyle'
  | 'statusBarTranslucent'
  | 'supportedOrientations'
> = {
  // Renders the Android modal window on the GPU hardware layer for smooth backdrop fade/slide animations
  hardwareAccelerated: true,

  // Extends the modal backdrop edge-to-edge behind the Android bottom system navigation bar
  navigationBarTranslucent: true,

  // Presents the modal directly over the full screen on iOS while keeping the underlying screen visible underneath
  presentationStyle: 'overFullScreen',

  // Extends the modal backdrop behind the top Android status bar to prevent layout jumps or opaque status bar strips
  statusBarTranslucent: true,

  // Keeps iOS iPhone & iPad modals aligned with both portrait and landscape device orientations
  supportedOrientations: MODAL_SUPPORTED_ORIENTATIONS,
};
