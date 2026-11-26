// =============================================================================
// FILE: src/ui/components/AppLogo.tsx
// PURPOSE: Reusable brand logo image component rendering the bundled RTX5
//   application icon (`assets/adaptive-icon.png`).
// UI ROLE:
//   - Used as the default avatar image in the `SidebarDrawer` header when no
//     broker logo URL is configured or when a remote broker logo fails to load,
//     and anywhere else the RTX5 brand mark is displayed.
// =============================================================================

// Import the React Native `Image` component and its prop type definition.
import { Image, type ImageProps } from 'react-native';

// Bundled downscaled 192x192 UI asset for the RTX5 logo (~147 KB RGBA vs 4 MB for 1024x1024 adaptive-icon.png).
export const APP_LOGO_SOURCE = require('../../../assets/app-logo-ui.png');

// Accept all standard React Native `ImageProps` except `source`, which is fixed to `APP_LOGO_SOURCE`.
type AppLogoProps = Omit<ImageProps, 'source'>;

// Render the RTX5 brand logo image with sensible defaults for accessibility and aspect-fill sizing.
export function AppLogo({
  // Default screen-reader label identifying the brand mark as "RTX5 logo".
  accessibilityLabel = 'RTX5 logo',

  // Default resize mode ('cover') so the logo cleanly fills circular or rounded-square avatar frames.
  resizeMode = 'cover',

  // Collect all remaining `ImageProps` (such as `style`, `testID`, `fadeDuration`).
  ...props
}: AppLogoProps) {
  // Render the underlying React Native `Image` bound to the static RTX5 icon asset.
  return (
    <Image

      // Forward caller-supplied image props (`style`, layout callbacks, etc.).
      {...props}

      // Apply the accessibility label for screen readers.
      accessibilityLabel={accessibilityLabel}

      // Apply the image scaling mode (`cover` by default).
      resizeMode={resizeMode}

      // Always bind the bundled RTX5 adaptive icon asset as the image source.
      source={APP_LOGO_SOURCE}
    />
  );
}
