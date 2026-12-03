/**
 * ============================================================================
 * FILE: src/utils/installRuntimeConsole.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a side-effect bootstrap module imported at the very top of `app/_layout.tsx`.
 * When imported, it immediately installs the security-redacted console wrapper
 * (`installSecurityRedactedConsole()`) so that any logs, warnings, or errors
 * emitted during module initialization have sensitive tokens/passwords scrubbed
 * and handled errors do not trigger Expo's intrusive red/yellow LogBox overlay.
 *
 * UI NOTE:
 * Indirectly prevents Expo's dev LogBox overlay from popping up over the UI on
 * handled diagnostic warnings/errors; does not render UI components itself.
 * ============================================================================
 */

// Register the RN 0.88 Bridgeless `RCTEventEmitter` compatibility shim before any
// native iOS view mounts so stray legacy `RCTEventDispatcher sendEvent:` calls
// cannot throw a fatal `Module has not been registered as callable` error.
import { installBridgelessEventEmitterCompat } from './bridgelessEventEmitterCompat';

// Install the OTA fatal crash recovery interceptor BEFORE `Sentry.init()` runs
// in `app/_layout.tsx` so Sentry wraps our handler and always flushes crash
// reports first before handing off to Safe Recovery Mode.
import { installOtaFatalErrorInterceptor } from './otaCrashRecovery';

// Import the console installer that wraps global console methods with secret redaction.
import { installSecurityRedactedConsole } from './securityRedactedConsole';

installBridgelessEventEmitterCompat();

// Idempotent: no-op if `entry-classic.js` already installed it at Frame 0.
installOtaFatalErrorInterceptor();

// Install during module evaluation so imports mounted by the root layout cannot
// emit a handled warning/error before the Expo LogBox-safe console is active.
installSecurityRedactedConsole();
