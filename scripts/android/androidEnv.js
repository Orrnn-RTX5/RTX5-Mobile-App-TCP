/**
 * FILE: scripts/android/androidEnv.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Shared helper library that finds the Android development tools installed on
 *   this Windows/macOS/Linux machine (Android SDK, Java runtime, ADB, Emulator,
 *   Build-Tools, and saved Android Virtual Devices / AVDs).
 *   It checks whether anything required is missing, updates `android/local.properties`,
 *   and builds the environment variables needed by child processes that build or
 *   run the Android app.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   Not run directly — imported by `doctor-android.js`, `run-android.js`,
 *   `start-dev-client-usb.js`, and `install-expo-go-54.js`.
 *
 * KEY ENVIRONMENT VARIABLES READ:
 *   - `ANDROID_HOME` / `ANDROID_SDK_ROOT`: custom path to the Android SDK folder.
 *   - `JAVA_HOME`: custom path to the Java installation (defaults to Android Studio's JBR).
 *   - `LOCALAPPDATA` / `USERPROFILE`: standard Windows folders used as fallbacks.
 *
 * WORDS USED:
 *   - SDK (Software Development Kit): Google's folder of Android compilers and tools.
 *   - ADB (Android Debug Bridge): command-line tool that talks to a phone over USB.
 *   - AVD (Android Virtual Device): a saved software phone profile for the emulator.
 *   - JBR (JetBrains Runtime): the Java version bundled inside Android Studio.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

// Exact Android SDK Build-Tools version that our native Android Gradle config expects.
const REQUIRED_BUILD_TOOLS_VERSION = '36.0.0';

// Removes empty/null entries and duplicates while keeping the original priority order.
function unique(items) {
  return Array.from(new Set(items.filter(Boolean)));
}

// Lists possible folders where the Android SDK might live, checking env vars first then Windows defaults.
function getSdkCandidates(env = process.env) {
  return unique([
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk') : null,
    env.USERPROFILE ? path.join(env.USERPROFILE, 'AppData', 'Local', 'Android', 'Sdk') : null,
  ]);
}

// Lists possible Java installation folders, preferring `JAVA_HOME` then Android Studio's bundled runtime.
function getJavaCandidates(env = process.env) {
  return unique([
    env.JAVA_HOME,
    'C:\\Program Files\\Android\\Android Studio\\jbr',
    'C:\\Program Files\\Android\\Android Studio\\jre',
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'Android Studio', 'jbr') : null,
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'Android Studio', 'jre') : null,
  ]);
}

// Walks through a prioritized list of paths and returns the first one that actually exists on disk.
function firstExistingPath(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

// Finds the active Android SDK root folder along with all candidate locations that were checked.
function resolveSdkRoot(env = process.env) {
  const candidates = getSdkCandidates(env);
  const pathValue = firstExistingPath(candidates);

  return {
    path: pathValue,
    candidates,
  };
}

// Finds the active Java home folder along with all candidate locations that were checked.
function resolveJavaHome(env = process.env) {
  const candidates = getJavaCandidates(env);
  const pathValue = firstExistingPath(candidates);

  return {
    path: pathValue,
    candidates,
  };
}

// Computes exact executable paths for ADB, Emulator, SDK/AVD managers, Build-Tools, and Java.
function getToolPaths(sdkRoot, javaHome) {
  // Scan the `build-tools` directory to see which numeric versions (e.g. 36.0.0) are installed.
  const buildToolsRoot = sdkRoot ? path.join(sdkRoot, 'build-tools') : null;
  const buildToolsVersions = buildToolsRoot && fs.existsSync(buildToolsRoot)
    ? fs.readdirSync(buildToolsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];

  return {
    adb: sdkRoot ? path.join(sdkRoot, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : null,
    emulator: sdkRoot ? path.join(sdkRoot, 'emulator', process.platform === 'win32' ? 'emulator.exe' : 'emulator') : null,
    sdkManager: sdkRoot
      ? path.join(
          sdkRoot,
          'cmdline-tools',
          'latest',
          'bin',
          process.platform === 'win32' ? 'sdkmanager.bat' : 'sdkmanager'
        )
      : null,
    avdManager: sdkRoot
      ? path.join(
          sdkRoot,
          'cmdline-tools',
          'latest',
          'bin',
          process.platform === 'win32' ? 'avdmanager.bat' : 'avdmanager'
        )
      : null,
    buildToolsRoot,
    buildToolsVersions,
    requiredBuildTools: buildToolsRoot ? path.join(buildToolsRoot, REQUIRED_BUILD_TOOLS_VERSION) : null,
    java: javaHome ? path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : null,
  };
}

// Lists the names of all Android Virtual Devices (emulators) saved in the user's `.android/avd` folder.
function getExistingAvds(env = process.env) {
  const avdRoot = env.USERPROFILE ? path.join(env.USERPROFILE, '.android', 'avd') : null;
  if (!avdRoot || !fs.existsSync(avdRoot)) {
    return [];
  }

  return fs.readdirSync(avdRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith('.avd'))
    .map((entry) => entry.name.replace(/\.avd$/, ''))
    .sort();
}

// Runs a full health check of the local Android toolchain and collects blocking `issues` vs optional `warnings`.
function inspectAndroidEnv(projectRoot, env = process.env) {
  const sdk = resolveSdkRoot(env);
  const java = resolveJavaHome(env);
  const tools = getToolPaths(sdk.path, java.path);
  const existingAvds = getExistingAvds(env);
  const issues = [];
  const warnings = [];

  // Step 1: Verify the Android SDK folder and Java binary are present.
  if (!sdk.path) {
    issues.push({
      code: 'missing-sdk',
      message: 'Android SDK root was not found.',
    });
  }

  if (!java.path) {
    issues.push({
      code: 'missing-java',
      message: 'Java runtime was not found. Android Studio JBR is expected at C:\\Program Files\\Android\\Android Studio\\jbr.',
    });
  } else if (!fs.existsSync(tools.java)) {
    issues.push({
      code: 'missing-java-bin',
      message: `JAVA_HOME resolves to ${java.path} but ${tools.java} is missing.`,
    });
  }

  // Step 2: Check ADB (required for USB phones) and the Emulator binary (optional warning).
  if (sdk.path && !fs.existsSync(tools.adb)) {
    issues.push({
      code: 'missing-adb',
      message: `ADB is missing at ${tools.adb}. Install the Android SDK Platform-Tools package.`,
    });
  }

  if (sdk.path && !fs.existsSync(tools.emulator)) {
    warnings.push({
      code: 'missing-emulator',
      message: `Android emulator binary is missing at ${tools.emulator}. This is optional when using a physical device.`,
    });
  }

  // Step 3: Verify the exact required Build-Tools version is installed for Gradle builds.
  if (sdk.path && !tools.buildToolsVersions.length) {
    issues.push({
      code: 'missing-build-tools',
      message: `Android SDK Build-Tools are not installed under ${tools.buildToolsRoot}. Install Build-Tools ${REQUIRED_BUILD_TOOLS_VERSION}.`,
    });
  } else if (
    sdk.path &&
    tools.buildToolsVersions.length &&
    !tools.buildToolsVersions.includes(REQUIRED_BUILD_TOOLS_VERSION)
  ) {
    issues.push({
      code: 'build-tools-version-mismatch',
      message: `Build-Tools ${REQUIRED_BUILD_TOOLS_VERSION} are required but only found: ${tools.buildToolsVersions.join(', ')}.`,
    });
  }

  // Step 4: Warn (do not fail) if no virtual device profile exists yet.
  if (sdk.path && !existingAvds.length) {
    warnings.push({
      code: 'no-avd',
      message: 'No Android Virtual Device was found under %USERPROFILE%\\.android\\avd.',
    });
  }

  return {
    projectRoot,
    sdk,
    java,
    tools,
    existingAvds,
    issues,
    warnings,
  };
}

// Writes `android/local.properties` with the escaped SDK path so Gradle knows where the Android SDK lives.
function ensureLocalProperties(projectRoot, sdkRoot) {
  if (!sdkRoot) {
    return null;
  }

  const androidRoot = path.join(projectRoot, 'android');
  if (!fs.existsSync(androidRoot)) {
    return null;
  }

  // Java `.properties` files treat backslashes as escape characters, so Windows paths need doubled backslashes.
  const localPropertiesPath = path.join(androidRoot, 'local.properties');
  const normalizedSdkRoot = sdkRoot.replace(/\\/g, '\\\\');
  const contents = `sdk.dir=${normalizedSdkRoot}${os.EOL}`;

  // Only rewrite the file when missing or out of date to avoid unnecessary file-watcher churn.
  if (!fs.existsSync(localPropertiesPath) || fs.readFileSync(localPropertiesPath, 'utf8') !== contents) {
    fs.writeFileSync(localPropertiesPath, contents, 'utf8');
  }

  return localPropertiesPath;
}

// Returns a cloned environment object with `ANDROID_HOME`, `JAVA_HOME`, and tool folders prepended to `Path`.
function buildAndroidEnv(baseEnv, state) {
  const env = { ...baseEnv };

  if (state.sdk.path) {
    env.ANDROID_HOME = state.sdk.path;
    env.ANDROID_SDK_ROOT = state.sdk.path;
  }

  if (state.java.path) {
    env.JAVA_HOME = state.java.path;
  }

  // Prepend ADB, Emulator, and Java folders so spawned commands find our resolved binaries first.
  const pathEntries = [];

  if (state.tools.adb) {
    pathEntries.push(path.dirname(state.tools.adb));
  }

  if (state.tools.emulator) {
    pathEntries.push(path.dirname(state.tools.emulator));
  }

  if (state.tools.java) {
    pathEntries.push(path.dirname(state.tools.java));
  }

  env.Path = `${unique(pathEntries).join(path.delimiter)}${path.delimiter}${baseEnv.Path ?? ''}`;

  return env;
}

// Formats the inspection results into a readable multi-line summary for terminal diagnostics.
function formatDoctorReport(state) {
  const sdkDisplay = state.sdk.path ?? '(not found)';
  const javaDisplay = state.java.path ?? '(not found)';
  const buildToolsDisplay = state.tools.buildToolsVersions.length
    ? state.tools.buildToolsVersions.join(', ')
    : '(none)';
  const avdDisplay = state.existingAvds.length ? state.existingAvds.join(', ') : '(none)';

  return [
    `Project: ${state.projectRoot}`,
    `Android SDK: ${sdkDisplay}`,
    `Java Home: ${javaDisplay}`,
    `ADB: ${state.tools.adb && fs.existsSync(state.tools.adb) ? state.tools.adb : '(missing)'}`,
    `Emulator: ${state.tools.emulator && fs.existsSync(state.tools.emulator) ? state.tools.emulator : '(missing)'}`,
    `Build-Tools: ${buildToolsDisplay}`,
    `AVDs: ${avdDisplay}`,
  ].join(os.EOL);
}

module.exports = {
  REQUIRED_BUILD_TOOLS_VERSION,
  buildAndroidEnv,
  ensureLocalProperties,
  formatDoctorReport,
  inspectAndroidEnv,
};
