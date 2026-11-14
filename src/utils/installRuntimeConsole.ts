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

// Import the console installer that wraps global console methods with secret redaction.
import { installSecurityRedactedConsole } from './securityRedactedConsole';

// Install during module evaluation so imports mounted by the root layout cannot
// emit a handled warning/error before the Expo LogBox-safe console is active.
installSecurityRedactedConsole();
