/**
 * FILE: scripts/android/doctor-android.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Diagnostic ("doctor") command that checks whether this computer has all
 *   Android tools needed to build and run the app locally (Android SDK, Java,
 *   ADB, Build-Tools 36.0.0, and optional Emulator/AVDs).
 *   Prints a status report, warns about optional items, and if anything required
 *   is missing prints exact installation steps and exits with code 1.
 *
 * HOW TO RUN IT:
 *   npm run doctor:android
 *   (or: node ./scripts/android/doctor-android.js)
 */

const fs = require('fs');
const path = require('path');
const {
  REQUIRED_BUILD_TOOLS_VERSION,
  formatDoctorReport,
  inspectAndroidEnv,
} = require('./androidEnv');

// Step 1: Locate the app root folder and run the full Android toolchain inspection.
const projectRoot = path.resolve(__dirname, '..', '..');
const state = inspectAndroidEnv(projectRoot);

// Step 2: Print the detected paths summary and any non-blocking warnings.
console.log(formatDoctorReport(state));

if (state.warnings.length) {
  console.log('\nWarnings:');
  for (const warning of state.warnings) {
    console.log(`- ${warning.message}`);
  }
}

// Step 3: Exit cleanly (code 0) when there are no blocking problems.
if (!state.issues.length) {
  console.log('\nAndroid toolchain looks ready for `npm run android`.');
  process.exit(0);
}

// Step 4: Print every blocking issue and show either a ready-to-copy command or Android Studio UI steps.
console.error('\nAndroid environment is not ready:');
for (const issue of state.issues) {
  console.error(`- ${issue.message}`);
}

if (state.sdk.path && state.tools.sdkManager && fs.existsSync(state.tools.sdkManager)) {
  console.error('\nInstall the missing SDK packages with:');
  console.error(
    `"${state.tools.sdkManager}" --sdk_root="${state.sdk.path}" "platform-tools" "platforms;android-36" "build-tools;${REQUIRED_BUILD_TOOLS_VERSION}"`
  );
} else {
  console.error('\nInstall the missing SDK components from Android Studio > SDK Manager:');
  console.error('- Android SDK Command-line Tools (latest)');
  console.error('- Android SDK Platform-Tools');
  console.error('- Android SDK Platform 36');
  console.error(`- Android SDK Build-Tools ${REQUIRED_BUILD_TOOLS_VERSION}`);
}

// Remind developers that virtual devices are optional if they test on a real USB phone.
if (!state.existingAvds.length) {
  console.error('\nNo AVD was found. This is optional for a USB-connected physical device.');
}

process.exit(1);
