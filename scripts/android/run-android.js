/**
 * FILE: scripts/android/run-android.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Wrapper around `expo run:android` that builds and installs the full native
 *   Android app on a connected phone or emulator.
 *   Before launching Expo, it verifies the Android SDK / Java toolchain is ready,
 *   writes `android/local.properties` so Gradle can find the SDK, and injects
 *   `ANDROID_HOME` and `JAVA_HOME` into the child process environment.
 *
 * HOW TO RUN IT:
 *   npm run android
 *   (or: node ./scripts/android/run-android.js [extra expo run:android flags])
 */

const { spawn } = require('child_process');
const path = require('path');
const {
  buildAndroidEnv,
  ensureLocalProperties,
  formatDoctorReport,
  inspectAndroidEnv,
} = require('./androidEnv');

// Step 1: Check the local Android SDK and Java setup; fail early with a clear report if anything is missing.
const projectRoot = path.resolve(__dirname, '..', '..');
const state = inspectAndroidEnv(projectRoot);

if (state.issues.length) {
  console.error(formatDoctorReport(state));
  console.error('\nAndroid environment is not ready. Run `npm run doctor:android` for the full checklist.');
  process.exit(1);
}

// Step 2: Make sure `android/local.properties` points Gradle to the resolved Android SDK folder.
ensureLocalProperties(projectRoot, state.sdk.path);

// Step 3: Build the environment variables and launch Expo's CLI directly via Node (avoiding fragile `npx.cmd` wrappers).
const env = buildAndroidEnv(process.env, state);
const expoCliPath = path.join(path.dirname(require.resolve('expo/package.json')), 'bin', 'cli');
const expoArgs = [expoCliPath, 'run:android', ...process.argv.slice(2)];
const child = spawn(process.execPath, expoArgs, {
  cwd: projectRoot,
  env,
  stdio: 'inherit',
});

// Step 4: Forward the child process's exit status or termination signal back to the caller.
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 1);
});

child.on('error', (error) => {
  console.error(`Failed to start Expo Android runner: ${error.message}`);
  process.exit(1);
});
