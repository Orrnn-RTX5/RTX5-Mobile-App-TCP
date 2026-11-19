// =============================================================================
// FILE: src/ui/components/X5StartupSplash.tsx
// PURPOSE: Barrel re-export of the animated `X5StartupSplash` vector splash
//   screen component and its geometry/theme constants from
//   `src/components/X5StartupSplash.tsx`.
// UI ROLE:
//   - Allows UI-layer callers inside `src/ui/` to import `X5StartupSplash`, its
//     SVG path constants (`FIVE_PATH`, `WING_PATH`), pulse animation durations,
//     and theme definitions from `src/ui/components/X5StartupSplash`.
// =============================================================================

// Re-export all named splash screen constants, helper functions, component, and prop types.
export {
  FIVE_PATH,
  WING_PATH,
  X5_STARTUP_SPLASH_PULSE_CYCLE_DURATION_MS,
  X5_STARTUP_SPLASH_PULSE_HALF_DURATION_MS,
  X5_STARTUP_SPLASH_THEMES,
  X5_STARTUP_SPLASH_VIEW_BOX,
  X5StartupSplash,
  resolveX5StartupSplashDimensions,
  type X5StartupSplashProps,
} from '../../components/X5StartupSplash';

// Re-export the default `X5StartupSplash` component export.
export { default } from '../../components/X5StartupSplash';
