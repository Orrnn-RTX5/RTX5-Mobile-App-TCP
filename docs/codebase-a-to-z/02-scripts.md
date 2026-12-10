# Build, Dev, Verification & XPrem OTA Scripts (scripts/)

- **Module ID:** `m02` (Phase 1)
- **Status:** COMPLETE (100% line-verified)
- **Scope:** `35` files · `7,661` lines · `339.5 KB` · `16` chunks
- **Qwen 4 Tokens Used:** `212,522` (Input: `139,265`, Output: `73,257`)
- **Read-Only Guarantee:** Zero source code files modified; every line `1..N` fed untruncated.

---
<!-- chunk:m02-c001 in=9378 out=5245 verified=true -->

## `scripts/android/androidEnv.js` (Lines 1–310 of 310)

- **Purpose:** This is a shared helper library for resolving Android development toolchain paths on the local machine (Android SDK, Java runtime, ADB, Emulator, Build-Tools, AVDs). It performs environment inspection, writes `android/local.properties` for Gradle, and constructs environment variable maps for child processes that build or run the Android app. It serves as the diagnostic and configuration foundation for the `doctor-android.js` command and other Android-related scripts.

- **Why We Use It:** This abstraction centralizes all Android toolchain discovery logic so that multiple scripts (`doctor-android.js`, `run-android.js`, `start-dev-client-usb.js`, `install-expo-go-54.js`) can share consistent path resolution. The candidate-list pattern with `unique()` allows graceful fallback across different installation layouts (custom env vars → Windows defaults → user-specific paths), which is essential for cross-developer consistency.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–26:** Large JSDoc header block documenting what the script does, which scripts import it, which environment variables it reads, and defining key Android terminology (SDK, ADB, AVD, JBR). This serves as onboarding documentation for developers unfamiliar with the Android toolchain.

  - **L28–30:** Imports `fs`, `os`, and `path` — standard Node.js modules needed for filesystem checks, OS-specific EOL/path handling, and cross-platform path joining.

  - **L32–33:** Defines `REQUIRED_BUILD_TOOLS_VERSION = '36.0.0'` as a constant. This pins the exact Build-Tools version expected by the project's native Android Gradle configuration, ensuring version consistency between CI and local dev.

  - **L35–38:** `unique(items)` — filters out falsy values (`Boolean`) then deduplicates via `new Set()`. This utility is used throughout to clean candidate path lists that may contain `null` or duplicates from overlapping env vars.

  - **L40–48:** `getSdkCandidates(env)` — returns an ordered, deduplicated array of possible Android SDK locations. Checks `ANDROID_HOME`, `ANDROID_SDK_ROOT`, then Windows-specific `LOCALAPPDATA` and `USERPROFILE` paths. The `env` parameter defaults to `process.env` for testability.

  - **L50–59:** `getJavaCandidates(env)` — returns possible Java home directories. Checks `JAVA_HOME` first, then hardcoded Android Studio JBR paths (both `C:\Program Files` locations and `LOCALAPPDATA` variants). Covers the common installation paths for Android Studio's JetBrains Runtime.

  - **L61–70:** `firstExistingPath(candidates)` — iterates the candidate list and returns the first path that exists on disk via `fs.existsSync()`. Returns `null` if none found. This is the core resolution strategy for all tool discovery.

  - **L72–81:** `resolveSdkRoot(env)` — combines `getSdkCandidates` and `firstExistingPath` to resolve the Android SDK root. Returns both the resolved `path` and the full `candidates` array for diagnostic output.

  - **L83–92:** `resolveJavaHome(env)` — same pattern as `resolveSdkRoot` but for the Java runtime location. Returns the resolved path and candidates list.

  - **L94–131:** `getToolPaths(sdkRoot, javaHome)` — computes exact paths for ADB, Emulator, sdkmanager, avdmanager, Build-Tools, and Java executables. Handles platform-specific extensions (`.exe` on `win32`, bare names otherwise). Scans the `build-tools` directory for installed versions using `fs.readdirSync` with `withFileTypes: true` for efficient directory entry type checking. The `REQUIRED_BUILD_TOOLS_VERSION` is used to compute `requiredBuildTools` path.

  - **L133–144:** `getExistingAvds(env)` — scans the `.android/avd` folder under `USERPROFILE` for virtual device profiles. Filters for entries ending in `.avd` and strips the extension. Returns a sorted array of AVD names. Only works on Windows/macOS where `USERPROFILE` is set.

  - **L146–224:** `inspectAndroidEnv(projectRoot, env)` — the main health-check function. Performs a four-step verification:
    1. **L155–173:** Checks SDK and Java presence. Pushes blocking `issues` for missing SDK or Java binary. Uses `else if` at L168 to separately detect when `JAVA_HOME` resolves but the `java` binary is missing within it.
    2. **L175–188:** Checks ADB (required, pushed to `issues`) and Emulator (optional, pushed to `warnings`). Clear separation of severity.
    3. **L190–205:** Verifies Build-Tools existence and version. Handles both "no build-tools at all" and "wrong version installed" cases with distinct error codes.
    4. **L207–213:** Warns (non-blocking) if no AVD exists. Returns a comprehensive state object with all resolution results, issues, and warnings.

  - **L226–248:** `ensureLocalProperties(projectRoot, sdkRoot)` — writes the `android/local.properties` file that Gradle requires to locate the Android SDK. At L239, it escapes backslashes for Java `.properties` format. At L243, it only rewrites when content has changed to avoid unnecessary file-system churn and file-watcher triggers.

  - **L250–281:** `buildAndroidEnv(baseEnv, state)` — clones `baseEnv` and sets `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `JAVA_HOME`, and prepends tool directories to `Path`. Uses `unique()` at L278 to deduplicate path entries. Falls back to empty string if `baseEnv.Path` is undefined.

  - **L283–301:** `formatDoctorReport(state)` — formats a human-readable multi-line diagnostic summary. Uses `os.EOL` for cross-platform line endings. Shows existence checks for ADB and Emulator with `(missing)` fallbacks.

  - **L303–309:** Module exports — exposes `REQUIRED_BUILD_TOOLS_VERSION`, `buildAndroidEnv`, `ensureLocalProperties`, `formatDoctorReport`, and `inspectAndroidEnv`. Notably does NOT export internal helpers like `getSdkCandidates`, `resolveSdkRoot`, etc., keeping the public API clean.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local filesystem inspection utility with no network calls.

- **Strengths:**
  - L36–38: The `unique()` helper elegantly handles both null filtering and deduplication in one expression.
  - L61–70: `firstExistingPath` implements a clean priority-based fallback pattern that gracefully handles missing tools.
  - L146–224: `inspectAndroidEnv` clearly separates blocking `issues` from non-blocking `warnings`, enabling callers to differentiate severity.
  - L243: The conditional write pattern in `ensureLocalProperties` prevents unnecessary file-system writes, avoiding file-watcher churn.
  - L278: Using `unique()` on path entries prevents duplicate PATH entries that could slow down process spawning.
  - All functions accept an injectable `env` parameter (defaulting to `process.env`), making them testable without mocking.

- **Issues, Bugs & Risks:**
  - **L45–46:** The fallback path `env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk')` will always produce a Windows-style path even on macOS/Linux where `LOCALAPPDATA` happens to be set (e.g., in WSL). Similarly, `USERPROFILE` at L46 is Windows-specific. This means on non-Windows platforms, these fallbacks will either always be `null` or produce incorrect paths.
  - **L54–55:** The hardcoded Java paths (`C:\Program Files\Android\Android Studio\jbr` and `jre`) are Windows-specific. On macOS/Linux, these candidates are meaningless dead entries. The function works but is wasteful.
  - **L135:** `getExistingAvds` only uses `env.USERPROFILE` which is Windows-specific. On macOS/Linux, AVDs are at `~/.android/avd` regardless. This function will always return `[]` on non-Windows systems even if AVDs exist.
  - **L168:** `fs.existsSync(tools.java)` could throw if `tools.java` is `null` when `java.path` exists but `javaHome` is set to something unexpected. Actually, looking more carefully, L163 guards with `!java.path` and L168 is the `else if` branch, so `java.path` exists and `javaHome` is set — but `tools.java` would be `path.join(javaHome, 'bin', ...)` which should always be a string. This is safe.
  - **L211:** The error message references `%USERPROFILE%` which is Windows-specific syntax in a cross-platform tool. Minor inconsistency.
  - **L239:** The backslash escaping `sdkRoot.replace(/\\/g, '\\\\')` is correct for Java properties format, but does not handle the edge case where the SDK path itself contains `=` or `:` characters that could break the properties file format.

- **Recommended Changes & Improvements:**
  - Replace the Windows-only `USERPROFILE` check in `getExistingAvds` (L135) with `os.homedir()` + `path.join(os.homedir(), '.android', 'avd')` for cross-platform compatibility.
  - Use `os.platform()` guards in `getSdkCandidates` and `getJavaCandidates` to only include Windows-specific fallback paths on Windows, reducing noise on macOS/Linux.
  - In `ensureLocalProperties` (L239), also escape `=` and `:` in the SDK path for robustness against unusual directory names.
  - Consider adding a `test` parameter or documentation noting which functions are safe to call in CI environments without Android Studio installed.

---

## `scripts/android/bootstrap-android-sdk.ps1` (Lines 1–261 of 261)

- **Purpose:** This PowerShell script bootstraps the entire Android SDK toolchain from scratch on Windows. It downloads, verifies (SHA-256), and installs the Android command-line tools, platform-tools, a specific platform (android-37), and build-tools. It optionally installs emulator packages and creates a default AVD. It also persists user-level environment variables and updates `android/local.properties`.

- **Why We Use It:** This script ensures that every developer or CI worker has a consistent, version-pinned Android SDK installation. By reading from `WORKSPACE_TOOLCHAIN.json`, it guarantees that the toolchain versions match what the project's Gradle build expects. The SHA-256 verification prevents supply-chain tampering. It is a one-time setup script that eliminates manual SDK installation errors.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–4:** PowerShell `CmdletBinding` with a `$WithEmulator` switch parameter. This allows the caller to optionally include emulator packages and AVD creation without requiring separate script invocations.

  - **L6:** Sets `$ErrorActionPreference = 'Stop'` — all errors become terminating exceptions, preventing silent failures in subsequent commands. Critical for a bootstrap script that modifies system state.

  - **L8–9:** Computes `$projectRoot` and `$repositoryRoot` by navigating up two levels from `$PSScriptRoot`. Assumes the script lives at `<repo>/mobile-app/scripts/android/`, so two parents gives the repository root.

  - **L10–13:** Locates and loads `WORKSPACE_TOOLCHAIN.json` from the repository root. Throws immediately if missing, ensuring the script fails fast with a clear message rather than proceeding with undefined variables.

  - **L15–16:** Defines `$sdkRoot` as `%LOCALAPPDATA%\Android\Sdk` (standard Android Studio SDK location) and `$javaHome` as the hardcoded Android Studio JBR path. These are conventions for Windows developer machines.

  - **L17–18:** Sets a temp directory under `%TEMP%\rtx5-android-bootstrap` and constructs the command-line tools archive filename using the version from the toolchain manifest. The variable interpolation `$($toolchain.androidCommandLineToolsVersion)` handles property access within strings.

  - **L19–21:** Constructs filenames for platform-tools, platform archive, and build-tools archive using toolchain manifest properties. The `[string]` casts ensure proper type handling for JSON property values.

  - **L22–25:** Constructs full download URLs from Google's Android repository. All use `https://dl.google.com/android/repository/` as the base URL — the official Google SDK distribution endpoint.

  - **L26–33:** Defines temp paths for downloaded zip files and their extraction directories. Each tool gets its own extraction folder to avoid conflicts.

  - **L34–40:** Computes final destination paths within the SDK root. Notable: `cmdline-tools` goes to `latest` subfolder (L38), matching Google's convention. Defines paths to `sdkmanager.bat` and `avdmanager.bat` (L39–40).

  - **L41–42:** Sets default AVD name from the manifest and defines the system image package `system-images;android-37.0;google_apis_playstore_ps16k;x86_64` — a 16KB page-size Play Store image for API 37.

  - **L43–49:** Builds `$requiredPackages` array. Empty by default; conditionally adds `emulator` and the system image only when `$WithEmulator` is set. This keeps the default bootstrap lightweight.

  - **L51–57:** `Ensure-Directory` — idempotent directory creation helper. Only creates if path doesn't exist, preventing errors on re-runs.

  - **L59–79:** `Add-PathEntry` — idempotent PATH manipulation. Splits existing PATH by `;`, checks if entry already exists (L74), prepends the new entry if absent, and rejoins. This prevents PATH bloat from repeated bootstrap runs.

  - **L81–89:** `Set-UserEnvironmentVariable` — persists environment variables at both the registry `User` level (L87) and the current process (`Env:` drive, L88). This dual-set pattern ensures both future and current session access.

  - **L91–101:** `Assert-Sha256` — computes SHA-256 hash and compares against expected value. Uses `.ToLowerInvariant()` on both sides for case-insensitive comparison. Throws with a descriptive message including the filename on mismatch. This is a critical security gate against supply-chain attacks.

  - **L103–114:** `Assert-SafeChildPath` — validates that a path resolves within an expected parent directory. Uses `[System.IO.Path]::GetFullPath()` and `OrdinalIgnoreCase` comparison. This prevents path-traversal attacks from malicious zip contents or misconfigured manifests.

  - **L116–127:** `Reset-Directory` — combines `Assert-SafeChildPath` safety check with recursive delete and re-creation. Used before extraction to ensure a clean state, preventing stale files from previous installs.

  - **L129–131:** Creates temp root, SDK root, and cmdline-tools destination directories. These are prerequisites for the download/extraction steps.

  - **L133–135:** Downloads command-line tools zip from Google's repository. Uses `-UseBasicParsing` (faster, no DOM parsing). Immediately verifies SHA-256 after download.

  - **L137:** Resets the cmdline-tools extraction directory to a clean state before extraction.

  - **L139:** Extracts the command-line tools zip with `-Force` to overwrite any existing files in the extraction directory.

  - **L141–142:** Resets the `latest` destination and copies extracted `cmdline-tools\*` contents into it. The `\*` wildcard ensures the contents are copied, not the folder itself.

  - **L144–146:** Downloads and verifies platform-tools (ADB, fastboot, etc.) with SHA-256 check.

  - **L148–155:** Resets extraction, expands platform-tools, asserts safe path, then replaces the existing `platform-tools` in the SDK root with the freshly extracted version.

  - **L157–167:** Downloads and installs a specific Android platform (e.g., android-37). Uses the manifest property `$toolchain.androidPlatform` for the folder name (L167) and resets existing installation before copying.

  - **L169–179:** Downloads and installs Build-Tools. Note L179: uses hardcoded `'android-16'` as the extracted folder name rather than `$toolchain.androidBuildTools` — this is a potential mismatch if the manifest specifies a different archive name.

  - **L181–195:** Post-installation verification. Reads `source.properties` from both platform and build-tools to confirm `Pkg.Revision` matches the manifest. Also runs `adb.exe version` and checks the output against the expected platform-tools version using regex (L192). This triple-check ensures the correct versions are actually installed.

  - **L197–199:** Validates that Android Studio's JBR exists at the expected path. Throws if not found, since Java is required for Gradle builds.

  - **L201–212:** Sets user-level environment variables (`ANDROID_HOME`, `ANDROID_SDK_ROOT`, `JAVA_HOME`) and updates both the registry User PATH and the current process PATH. Prepends platform-tools, emulator, and Java bin directories.

  - **L214–216:** Validates that `sdkmanager.bat` was successfully installed at the expected path.

  - **L218–222:** Accepts SDK licenses by piping 20 `y` responses to `sdkmanager --licenses`. The `1..20 | ForEach-Object { 'y' }` pattern handles the case where multiple licenses are shown sequentially.

  - **L224–230:** Conditionally installs emulator packages via `sdkmanager` using PowerShell array splatting (`@requiredPackages`). Only runs when `$WithEmulator` is true and packages are specified.

  - **L232–244:** Creates the default AVD if `$WithEmulator` is set and no existing AVD is found. Uses `avdManager create avd` with `--force` flag. Pipes `'no'` to skip the hardware camera question. Validates creation success.

  - **L246–252:** Writes `android/local.properties` with the SDK path (backslash-escaped for Java properties format). Gracefully skips if the `android/` directory doesn't exist (native directory not yet generated).

  - **L254–261:** Prints a completion summary with SDK root, Java home, platform-tools version, emulator status, and a note about opening a new terminal for PATH changes to take effect globally.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - `https://dl.google.com/android/repository/commandlinetools-win-<version>_latest.zip` — Android command-line tools download (L22)
  - `https://dl.google.com/android/repository/platform-tools_r<version>-win.zip` — Platform tools download (L23)
  - `https://dl.google.com/android/repository/<androidPlatformArchive>` — Android platform archive (L24)
  - `https://dl.google.com/android/repository/<androidBuildToolsArchive>` — Build-tools archive (L25)
  - All downloads use HTTP GET via `Invoke-WebRequest -UseBasicParsing`.
  - No retry logic on download failures.
  - SHA-256 verification is applied to all downloaded archives (L135, L146, L159, L171).

- **Strengths:**
  - L91–101: SHA-256 verification on all downloads provides supply-chain integrity checking.
  - L103–114: Path traversal protection via `Assert-SafeChildPath` prevents malicious archive contents from writing outside expected directories.
  - L181–195: Post-installation verification of `source.properties` and `adb version` ensures the correct versions are actually present, catching partial or corrupted installations.
  - L59–79: Idempotent PATH manipulation prevents PATH pollution from repeated runs.
  - L6: `$ErrorActionPreference = 'Stop'` ensures the script fails fast on any error rather than proceeding in an inconsistent state.
  - L17: Uses a project-specific temp folder (`rtx5-android-bootstrap`) to avoid conflicts with other tools.

- **Issues, Bugs & Risks:**
  - **L134, L145, L158, L170:** No retry logic on `Invoke-WebRequest`. Network failures will abort the entire bootstrap with no recovery mechanism. For a large download (platform archives can be 500MB+), this is a significant reliability risk.
  - **L179:** The extracted folder name `'android-16'` is hardcoded. If the manifest's `androidBuildToolsArchive` produces a folder named differently (e.g., `android-36`), this will fail. This should use a manifest-driven variable like `$toolchain.androidBuildTools` for the folder name.
  - **L134–145:** Downloaded zip files are never cleaned up after extraction, consuming disk space in `%TEMP%`.
  - **L42:** The system image package `android-37.0` appears to be a future/experimental API level. If Google changes the naming convention, this will break silently.
  - **L218–219:** The license acceptance uses 20 hardcoded `y` responses. If Google adds more than 20 licenses, the script will hang waiting for input. Conversely, if there are fewer licenses, the excess `y` inputs are harmless.
  - **L249:** Uses ASCII encoding for `local.properties`. While sufficient for paths, this could fail if the SDK path contains non-ASCII characters (unlikely but possible on international Windows installations).
  - **L192:** The regex match for adb version uses `(?:-|\s|$)` which assumes a specific version format. If Google changes their version string format, this verification will produce false negatives.

- **Recommended Changes & Improvements:**
  - Add retry logic with exponential backoff for `Invoke-WebRequest` calls (e.g., 3 retries with 5s, 10s, 20s delays) to handle transient network failures.
  - Replace the hardcoded `'android-16'` at L179 with a manifest-driven variable (e.g., `$toolchain.androidBuildToolsExtractFolder`) to decouple from Google's internal naming.
  - Add cleanup of downloaded zip files after successful extraction to reclaim disk space.
  - Consider adding a `--dry-run` flag to preview what would be installed without modifying the system.
  - Add a checksum cache or skip-if-already-installed check at the beginning to avoid re-downloading on repeated runs.
  - Replace the hardcoded `20` at L218 with a dynamic approach or add a comment explaining the rationale for the number.


---
<!-- chunk:m02-c002 in=10679 out=4042 verified=true -->

## `scripts/android/doctor-android.js` (Lines 1–69 of 69)
- **Purpose:** This script acts as a pre-flight diagnostic ("doctor") utility for the Android build toolchain. It verifies the presence and correctness of essential tools (Android SDK, Java/JDK, ADB, Build-Tools 36.0.0) and optional components (Emulator/AVDs). It provides a clear, actionable status report to developers, guiding them to install missing dependencies.
- **Why We Use It:** It significantly improves developer experience (DX) by automating environment setup validation. Instead of cryptic build failures later in the pipeline, this script catches environment misconfigurations immediately, enforcing a standardized toolchain setup across all development machines.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header comments explaining the script's purpose (diagnostics), how to run it (`npm run doctor:android`), and its role in checking Android tooling.
  - **L16–17:** Imports `fs` and `path` Node.js core modules for filesystem checks and path resolution.
  - **L18–22:** Imports `REQUIRED_BUILD_TOOLS_VERSION`, `formatDoctorReport`, and `inspectAndroidEnv` from the local `./androidEnv` module. This separates the diagnostic logic from the environment inspection logic.
  - **L25:** Calculates `projectRoot` by resolving two directories up from `__dirname` (assuming this script is in `scripts/android/`).
  - **L26:** Executes `inspectAndroidEnv(projectRoot)` to gather the current state of the Android environment, returning a `state` object containing paths, warnings, and issues.
  - **L29:** Prints the primary diagnostic report using `formatDoctorReport(state)`.
  - **L31–36:** Checks for non-blocking warnings in `state.warnings`. If present, iterates through them and prints them to the console.
  - **L39–42:** Checks if `state.issues` is empty. If no blocking issues are found, prints a success message and exits with code 0.
  - **L45–48:** If blocking issues exist, prints "Android environment is not ready:" and lists each issue message via `console.error`.
  - **L50–54:** Checks if the Android SDK path and SDK Manager executable exist. If so, it provides a precise, copy-pasteable command line string to install the missing SDK packages (`platform-tools`, `platforms;android-36`, `build-tools;...`).
  - **L55–61:** Fallback path if the SDK Manager is missing. Prints manual instructions for installing components via the Android Studio GUI.
  - **L63–66:** Checks if `state.existingAvds.length` is 0. Prints a note that having no Android Virtual Device (AVD) is optional if using a physical USB device.
  - **L68:** Exits with code 1 to signal failure to the calling process (CI/CD or npm).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **Clear User Feedback (L50-60):** Provides conditional instructions based on whether the SDK Manager is installed, offering either a CLI command or GUI instructions.
  - **Graceful Exit (L39-42):** Uses standard exit codes (0 for success, 1 for failure) suitable for CI pipelines.
  - **Separation of Concerns (L18-22):** Delegates complex environment inspection to `androidEnv`, keeping this file focused on formatting and user interaction.
- **Issues, Bugs & Risks:** None observed in this slice.
- **Recommended Changes & Improvements:**
  - Ensure `androidEnv` correctly handles cases where `state.tools` might be undefined to prevent crashes at L50.

---

## `scripts/android/ensureDeviceTcpBridge.js` (Lines 1–154 of 154)
- **Purpose:** This script ensures the native Binary TCP bridge (`librtx5tcp.so`) is running on a connected USB Android device. It is specifically designed for the "Expo Go" development workflow where custom native code cannot be embedded directly, requiring a standalone process to be pushed to the device via ADB.
- **Why We Use It:** Expo Go does not support custom C/C++ native modules via standard JSI. This script bridges the gap by compiling a minimal Java launcher, pushing it to `/data/local/tmp`, and executing it using `app_process`. This allows the JS layer in Expo Go to communicate with the local broker via TCP.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** Header comments explaining the script's role in the "Expo Go" workflow and defining terms like ABI and `app_process`.
  - **L23–26:** Imports `spawnSync`, `fs`, `os`, and `path` for process execution and filesystem manipulation.
  - **L29–36:** `isDeviceTcpBridgeRunning`: Uses `adb shell curl` to probe `http://127.0.0.1:18404/api/tcp-client/status`. Returns true if the response includes `"connected"`.
  - **L39–45:** `ensureDeviceTcpBridge`: Checks if the bridge is already running (Fast Path). If true, logs success and returns.
  - **L47–53:** Queries the device for its CPU ABI using `getprop ro.product.cpu.abi`. Defaults to `arm64-v8a` if the property is missing.
  - **L54–60:** Constructs the path to the native library (`librtx5tcp.so`) based on the detected ABI (`x86_64` vs `arm64-v8a`).
  - **L61–63:** Checks if the `.so` file exists locally. Returns false if missing.
  - **L65–70:** Prepares a temporary directory (`rtx5bridge`) and checks for the existence of `javac` and `d8` (Android Dex compiler) tools.
  - **L81–97:** Generates a minimal `MainApplication.java` source code string. This Java class loads `librtx5tcp.so` and calls `nativeStartRtx5Bridge`.
  - **L99–104:** Compiles the Java source to bytecode using `javac`.
  - **L105–114:** Converts the bytecode to a DEX jar (`bridge.jar`) using the `d8` tool.
  - **L118–120:** Verifies `bridge.jar` was created successfully.
  - **L122–132:** Pushes both `librtx5tcp.so` and `bridge.jar` to the device's `/data/local/tmp` directory using `adb push`.
  - **L133–140:** Executes the bridge on the device using `app_process` in the background (`nohup ... &`). It sets `RTX5_MOBILE_DATA_DIR` and redirects output to `bridge.log`.
  - **L142–150:** Probes the status endpoint one last time to confirm the bridge started successfully. Returns the result.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `http://127.0.0.1:18404/api/tcp-client/status` (Probed via `adb shell curl`).
  - **Protocol:** HTTP (Localhost on device).
  - **Response Check:** Looks for substring `"connected"`.
- **Strengths:**
  - **Robust Error Handling (L148-150):** Wraps the entire complex ADB/compilation chain in a `try...catch` block, returning `false` instead of crashing the host process if ADB commands fail.
  - **Idempotency (L41-45):** Checks for an existing running instance before attempting to compile and push files, preventing redundant work.
  - **ABI Detection (L47-60):** Correctly handles different device architectures (ARM vs x86).
- **Issues, Bugs & Risks:**
  - **Hardcoded Paths (L90, L123):** Assumes `/data/local/tmp` is writable and accessible. While standard for ADB, some strictly sandboxed devices might restrict this.
  - **Process Management (L137):** Uses `nohup` and backgrounding (`&`). If the script is run multiple times rapidly, it might spawn multiple instances of the bridge if the previous one isn't properly terminated (though L41 checks for this, there is a race condition window).
- **Recommended Changes & Improvements:**
  - Add a check to kill any existing `app_process` instances running `bridge.jar` before starting a new one to prevent port conflicts.

---

## `scripts/android/ensureHostTcpBridge.js` (Lines 1–107 of 107)
- **Purpose:** Ensures the Binary TCP bridge is available on the developer's host machine (laptop/PC) at `127.0.0.1:18404`. This is crucial for non-Android devices (like iPhones) or simulators that cannot run the native `.so` library directly but can reach the host machine via the network.
- **Why We Use It:** Supports cross-platform development (iOS/Android) on the same backend. It attempts to run a native host binary (`rtx5-host-bridge`) or, as a fallback, forwards the port from a connected Android device if the host binary is missing.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–21:** Header comments explaining the script's role for "Host machine" and "Loopback" usage.
  - **L23–26:** Imports `spawn`, `spawnSync`, `fs`, `os`, `path`.
  - **L29–40:** `isHostTcpBridgeRunning`: Probes `http://127.0.0.1:18404/api/tcp-client/status` using `curl`. Checks for `"connected"`.
  - **L43–49:** `ensureHostTcpBridge`: Checks if the bridge is already running (Fast Path).
  - **L51–58:** Checks for the existence of the host bridge executable (`rtx5-host-bridge.exe` on Windows, `rtx5-host-bridge` on others).
  - **L60–73:** If the executable exists, spawns it in a detached mode. Sets `RTX5_LOCAL_ADDR` to `127.0.0.1:18404`.
  - **L75–83:** Polls the status endpoint up to 12 times (with 250ms `Atomics.wait` pauses) to wait for the bridge to initialize.
  - **L86–98:** Fallback mechanism: If the host binary is missing but an Android device is available, it uses `adb forward tcp:18404 tcp:18404` to tunnel the connection from the phone to the host.
  - **L100–104:** Returns `false` if no bridge could be started or found.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoint:** `http://127.0.0.1:18404/api/tcp-client/status`.
  - **Protocol:** HTTP.
- **Strengths:**
  - **Cross-Platform Support (L32, L56):** Explicitly handles Windows (`.exe`) vs Unix executable naming.
  - **Smart Fallback (L86-98):** The ability to forward the port from an Android device allows iPhone developers to use the same TCP bridge infrastructure without compiling a host version.
  - **Detached Execution (L69-73):** Uses `detached: true` and `child.unref()` to ensure the bridge keeps running after the script finishes.
- **Issues, Bugs & Risks:**
  - **Atomics.wait Usage (L82):** While `Atomics.wait` blocks the thread (which is desirable here to wait for the child process), it is a synchronous operation. In a truly async Node.js environment, this blocks the event loop. However, since this is a startup script, it is likely acceptable.
  - **Fallback Logic (L88):** Relies on `usbDeviceAvailable` being passed correctly. If `adbCommand` is provided but the device is disconnected, `adb forward` will fail.
- **Recommended Changes & Improvements:**
  - Add logging to indicate *which* method was used (Host Binary vs ADB Forward) to help developers debug connectivity issues.

---

## `scripts/android/existingMetroSession.js` (Lines 1–297 of 297)
- **Purpose:** Manages the lifecycle and validation of the Metro bundler session. It detects existing Metro instances, validates them against the current project (Project Root, SDK Version, Runtime Type), and handles process termination or reuse logic for both USB and LAN/Tunnel modes.
- **Why We Use It:** Prevents "Port already in use" errors and ensures that the app connects to the correct backend project. It distinguishes between "Expo Go" (standard) and "RTX5" (custom runtime) modes, which is critical for the app's specific architecture.
- **Line-by-Line & Comment Walkthrough:**
  - **L28–35:** `sameProjectRoot`: Compares file paths, handling case-insensitivity on Windows.
  - **L38–51:** `parseLauncherFlags`: Parses CLI arguments (`--reuse-only`, `--restart`, `--clear`) to determine how to handle existing sessions.
  - **L54–65:** `parseListeningPidsFromNetstat`: Parses `netstat -ano` output (Windows) to find PIDs listening on a port.
  - **L68–102:** `getListeningPids`: Wrapper to get PIDs using `netstat` (Windows) or `lsof` (Unix).
  - **L104–115:** `defaultKillPid`: Terminates processes using `taskkill` (Windows) or `process.kill` (Unix).
  - **L118–141:** `stopProcessOnPort`: Iterates through PIDs found on a port, kills them, and waits (polls) until the port is free.
  - **L144–167:** `isMetroRunning`: Probes `http://127.0.0.1:<port>/status`. Checks for the specific string `packager-status:running` to confirm it is Metro and not another service.
  - **L170–177:** `androidProjectIntent`: Constructs the Android `am start` command string. Handles the difference between `exp://` (Expo Go) and `rtx5://` (Custom) schemes.
  - **L180–218:** `readMetroManifest`: Fetches the Expo manifest. Includes logic to resolve `hostUri` if it points to localhost but a tunnel/LAN address is needed.
  - **L221–237:** `verifyManifestCompatibility`: Critical validation. Checks if the manifest's `projectRoot` matches the current repo. Checks `runtimeVersion` to ensure the correct runtime (Expo Go vs Native) is being used.
  - **L240–284:** `reuseMetroSession`: Main orchestration function.
    - Checks if Metro is running.
    - If LAN/Tunnel: Validates manifest host matches the expected network interface (Wi-Fi vs Tunnel).
    - If USB: Validates `reverseSucceeded` (ADB forward) and launches the app via Intent.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Endpoints:**
    - `GET /status`: Returns `packager-status:running` (Metro Health Check).
    - `GET /`: Returns JSON Manifest (Expo Protocol).
    - `GET /_expo/link`: Used for redirect resolution (Expo Protocol).
  - **Response Fields:** `extra.expoClient.hostUri`, `runtimeVersion`, `extra._internal.projectRoot`.
- **Strengths:**
  - **Strict Validation (L221-237):** Prevents developers from accidentally connecting to the wrong project or runtime version, which causes subtle runtime bugs.
  - **Platform Awareness (L32, L69, L105):** Correctly handles Windows vs Unix differences in process management and path comparison.
  - **Timeouts/Retries (L181-217):** Implements retry logic for reading the manifest, handling transient network issues or slow Metro startup.
- **Issues, Bugs & Risks:**
  - **Complexity (L240-284):** This function has grown large with multiple conditional branches (LAN vs Tunnel vs USB). This makes it harder to test and maintain.
  - **Hardcoded Strings (L152):** Relies on `packager-status:running`. If a future Expo update changes this status string, the detection will break.
- **Recommended Changes & Improvements:**
  - Extract the LAN/Tunnel validation logic and USB validation logic into separate helper functions to reduce the complexity of `reuseMetroSession`.
  - Add unit tests specifically for `parseLauncherFlags` and `verifyManifestCompatibility` as these are pure functions with critical logic.

### Final Audit Summary
The provided scripts form a robust, albeit complex, toolchain for managing a custom React Native/Expo development environment.
1.  **`doctor-android.js`** is a solid utility for environment checks.
2.  **`ensureDeviceTcpBridge.js`** and **`ensureHostTcpBridge.js`** solve the difficult problem of bridging native code in restricted environments (Expo Go) and supporting cross-platform development.
3.  **`existingMetroSession.js`** is the most critical and complex file, ensuring that the correct backend project is used.

**Key Risk:** The reliance on `adb forward` and specific string matching (`packager-status:running`) creates a tight coupling to specific versions of Expo/Android tooling. Future updates to Expo SDK will likely require updates to these scripts.


---
<!-- chunk:m02-c003 in=7883 out=6556 verified=true -->

## `scripts/android/fix-expo-lan-firewall.ps1` (Lines 1–63 of 63)

- **Purpose:** This PowerShell script creates or updates a Windows Firewall inbound rule to allow Node.js TCP traffic on a configurable port (default 8081) from the local subnet, specifically for the RTX5 Expo LAN development workflow. It ensures developers can connect their physical Android devices to the Metro bundler over LAN without repeated firewall prompts.

- **Why We Use It:** Windows Defender Firewall frequently blocks incoming connections to development servers like Metro (the Expo/React Native bundler). This script automates the creation of persistent firewall rules so that Expo LAN mode works reliably on corporate or locked-down Windows machines. It supports both `-WhatIf` dry-run mode and actual execution via `SupportsShouldProcess`.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** `[CmdletBinding(SupportsShouldProcess = $true)]` — Enables common parameters like `-WhatIf` and `-Confirm`, standard for scripts that make system-level changes.
  - **L2–L8:** Parameter block defines `$Port` (validated 1–65535, default 8081 for Metro), `$InterfaceAlias` (default 'WiFi'), `$NodePath` (auto-resolves via `Get-Command node.exe` with `-ErrorAction Stop`), and `$ResultPath` for output logging.
  - **L10:** Sets `$ErrorActionPreference = 'Stop'` to halt on any error, preventing silent failures in firewall configuration.
  - **L12–L16:** Validates that `$NodePath` resolves to an actual file and that the filename is `node.exe` — prevents misconfiguration that would create firewall rules for the wrong executable.
  - **L17–L20:** Uses `Get-NetAdapter` to verify the network interface exists and is in `Up` state; throws if the adapter count isn't exactly 1 or isn't connected — prevents creating rules on nonexistent interfaces.
  - **L21–L22:** Constructs a unique rule name incorporating port and interface index for traceability; builds a human-readable description.
  - **L24–L29:** Inside `ShouldProcess` block, checks for administrator privileges via `WindowsPrincipal.IsInRole(Administrator)` — required for firewall modifications; throws with actionable message if not elevated.
  - **L30–L43:** Constructs the `@settings` hashtable with all firewall rule properties: `Name`, `Description`, `Direction` (Inbound), `Action` (Allow), `Profile` (Private + Public), `Protocol` (TCP), `LocalPort`, `RemoteAddress` (LocalSubnet only), `InterfaceAlias`, `Program`, and `EdgeTraversalPolicy` (Block to prevent UPnP bypass).
  - **L44–L49:** Uses `Get-NetFirewallRule` with `-PolicyStore PersistentStore` to check for existing rule; calls `Set-NetFirewallRule` if exists, otherwise `New-NetFirewallRule` with an additional `-DisplayName` parameter. The `-PolicyStore PersistentStore` ensures rules survive reboots.
  - **L50–L53:** Post-creation verification reads the rule from `ActiveStore` and confirms both `Enabled` is `'True'` and `Action` is `'Allow'` — catches group policy overrides that might disable the rule.
  - **L54–L57:** On success, writes a confirmation message to stdout and optionally to `$ResultPath` (UTF-8 encoded) for CI/CD integration.
  - **L58–L62:** Catch block writes error to `$ResultPath` if specified, then uses `Write-Error` and exits with code 1 for pipeline integration.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local firewall configuration script.

- **Strengths:**
  - L1: `SupportsShouldProcess` enables safe dry-run testing.
  - L14–L16: Explicit validation that `node.exe` filename matches expected executable.
  - L18: Adapter status check prevents rules on disconnected interfaces.
  - L21: Unique rule naming with port and interface index prevents conflicts.
  - L42: `EdgeTraversalPolicy = 'Block'` prevents NAT traversal bypass.
  - L50–L53: Post-creation verification catches policy overrides.
  - L57/L59: Consistent result logging to optional file for automation.

- **Issues, Bugs & Risks:**
  - **L18:** `$adapter.Count -ne 1` — if multiple adapters share the same alias, this will incorrectly fail. The `-Name` parameter should match exactly one adapter, but Windows allows duplicate names on different adapters.
  - **L46:** `Set-NetFirewallRule` uses splatting but the `DisplayName` parameter is only set in the `New-NetFirewallRule` path (L48), not in `$settings`, so updates may lose the friendly display name.
  - **L27:** Role check uses `WindowsBuiltInRole::Administrator` which may not catch all admin-equivalent groups (e.g., certain domain groups with firewall rights).

- **Recommended Changes & Improvements:**
  1. Add `DisplayName` to the `$settings` hashtable (around L43) so `Set-NetFirewallRule` also updates the display name.
  2. Consider using `Get-NetAdapter | Where-Object Name -eq $InterfaceAlias | Select-Object -First 1` instead of `@()` wrapper to handle duplicate adapter names gracefully.
  3. Add `-ErrorAction Stop` to L50's `Get-NetFirewallRule` to catch unexpected failures during verification.

---

## `scripts/android/generate-launcher-icons.js` (Lines 1–119 of 119)

- **Purpose:** This Node.js script generates Android launcher icons from the iOS app icon defined in `app.json`. It creates two outputs: (1) an adaptive icon foreground image sized for Android's 66dp circular safe zone, and (2) a legacy rounded-square icon for older Android launchers.

- **Why We Use It:** Android's adaptive icon system requires careful sizing to prevent logo clipping across diverse launcher shapes (circles, squircles, teardrops). This script analyzes the source artwork, measures its extent, and scales it to fit within Android's safe zone without modification to the original iOS icon, maintaining brand consistency across platforms.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L21:** Documentation block explaining the script's purpose, usage (`node ./scripts/android/generate-launcher-icons.js`), and key concepts: adaptive icons, 66dp safe zone, and anti-aliasing.
  - **L23–L24:** Imports `node:path` for filesystem operations and `jimp-compact` for image processing (lighter alternative to full Jimp).
  - **L26–L27:** Resolves `projectRoot` two levels up from `scripts/android/` to locate the app's root directory.
  - **L30–L36:** Step 1 loads `app.json` config, resolves the iOS icon path, reads the source image with Jimp, extracts bitmap dimensions, and validates the source is square (throws if `width !== height`).
  - **L38–L44:** Step 2 validates the top-left pixel matches `config.android.adaptiveIcon.backgroundColor` — ensures the Android background color configuration matches the actual iOS artwork pixels, preventing mismatched composite backgrounds.
  - **L46–L65:** Step 3 scans every pixel to measure `artworkRadius` — the maximum Euclidean distance from center to any pixel that differs from background by more than 8 units (contrast threshold). This detects the visible logo extent. Uses `Math.hypot()` for precise radial measurement.
  - **L66:** Validates that artwork was found (`artworkRadius > 0`); throws if source icon is blank.
  - **L68–L82:** Step 4 calculates `safeRadius` as 66/108 of width (Android's guaranteed safe zone), subtracts 3px cushion, then scales the source to fit within this radius. Creates a transparent canvas (`0x00000000`) and composites the resized source at calculated offset to center it. Writes to `config.android.adaptiveIcon.foregroundImage` path.
  - **L84–L98:** Step 5 creates legacy launcher icon: crops to 72/108 viewport (the standard visible area), then composites onto background-colored canvas. Comment explains this matches the "rounded-square preview" for launchers without adaptive icon support.
  - **L100–L109:** Anti-aliasing implementation using `scan()` to iterate every pixel. Calculates corner coverage using rounded rectangle geometry: clamps corner center point, computes `Math.hypot()` distance, and maps to alpha channel. The 0.2 radius ratio creates smooth 20% rounded corners.
  - **L110–L111:** Writes legacy icon to `config.android.icon` path; logs success with artwork size for debugging.
  - **L114–L118:** Top-level error handler catches promise rejections, logs errors, and sets `process.exitCode = 1` for CI integration.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local image processing script.

- **Strengths:**
  - L36: Validates source is square before processing, preventing aspect ratio issues.
  - L42–L44: Cross-validates Android background config against actual pixel data.
  - L49–L65: Radial measurement handles complex logo shapes (not just bounding box).
  - L58: Contrast threshold of 8 filters out anti-aliasing artifacts.
  - L69–L70: Proper safe zone calculation (66/108) with 3px safety cushion.
  - L100–L109: Mathematically correct anti-aliased rounded corners using `scan()`.

- **Issues, Bugs & Risks:**
  - **L41:** `cssColorToHex` may not handle all color formats (e.g., RGBA with alpha, named colors) consistently across Jimp versions.
  - **L58:** Hard-coded contrast threshold of `8` may need tuning for different artwork styles (e.g., subtle gradients, watermarks).
  - **L76:** `Jimp.RESIZE_BICUBIC` is deprecated in newer Jimp versions in favor of the `resize()` plugin pattern.
  - **L91:** Chained `.crop()` on cloned canvas may have edge cases with negative coordinates if viewport calculation produces odd values.

- **Recommended Changes & Improvements:**
  1. Add error handling around `Jimp.read()` and `Jimp.cssColorToHex()` for better diagnostics on malformed configs.
  2. Make the contrast threshold configurable via a constant at the top of the file for easier tuning.
  3. Consider adding a visual preview output (side-by-side comparison) for QA verification.
  4. Update Jimp API calls to match current version's resize/crop patterns if upgrading.

---

## `scripts/android/install-expo-go-54.js` (Lines 1–57 of 57)

- **Purpose:** This Node.js utility script downloads and sideloads Expo Go 54.0.8 APK onto a USB-connected Android device via ADB. It's designed for downgrading from incompatible newer versions.

- **Why We Use It:** RTX5 pins to Expo Go 54.0.8 for SDK compatibility. When developers accidentally install newer Expo Go versions, this script provides a reliable way to downgrade by first uninstalling the incompatible version, then installing the pinned version.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L17:** Documentation block explaining the script downloads Expo Go 54.0.8, removes incompatible builds, and sideloads via ADB. Documents required environment: Windows, Android SDK, USB debugging enabled. Lists environment variables read: `LOCALAPPDATA` for ADB path, `TEMP` for APK temp storage.
  - **L19–L21:** Imports `fs` for filesystem operations, `path` for path manipulation, and `child_process.execSync` for ADB command execution.
  - **L23–L26:** Hardcodes: `adbPath` to `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`, `targetApk` to temp folder, and `downloadUrl` to GitHub release URL for Expo Go 54.0.8.
  - **L29–L36:** Step 1 uses `fetch()` to download APK binary, validates response status, converts to Buffer, writes to temp path, logs file size in MB.
  - **L38–L44:** Step 2 uninstalls existing `host.exp.exponent` package to prevent downgrade failures. Wraps in try/catch since uninstall may fail if no version is installed.
  - **L46–L49:** Step 3 installs APK with `-r` (reinstall) and `-d` (allow version downgrade) flags, using inherited stdio for real-time output.
  - **L52–L56:** Top-level error handler logs error and exits with code 1.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Download URL:** `https://github.com/expo/expo-go-releases/releases/download/Expo-Go-54.0.8/Expo-Go-54.0.8.apk`
  - **Protocol:** HTTPS GET request, binary response (APK file)
  - **ADB Commands:** `adb uninstall host.exp.exponent`, `adb install -r -d <apk-path>`

- **Strengths:**
  - L33: Checks `res.ok` before processing response.
  - L40–L44: Gracefully handles uninstall failures (package may not exist).
  - L48: Uses `-d` flag to explicitly allow version downgrade.
  - L48: Uses `stdio: 'inherit'` for real-time ADB output visibility.

- **Issues, Bugs & Risks:**
  - **L24:** Hardcoded Windows path assumes Windows-only usage; will fail on macOS/Linux.
  - **L26:** GitHub URL may become stale if Expo changes their release naming convention.
  - **L32:** Uses global `fetch()` which requires Node.js 18+; no fallback for older Node versions.
  - **L39:** Comment mentions "version 57" but script installs 54.0.8 — inconsistent documentation.
  - **L24:** No validation that `LOCALAPPDATA` or `TEMP` environment variables exist.

- **Recommended Changes & Improvements:**
  1. Add cross-platform support by detecting OS and using appropriate ADB path conventions.
  2. Add validation for required environment variables at script start.
  3. Update comment on L39 to reflect actual behavior or use a generic message.
  4. Consider adding checksum verification for downloaded APK integrity.
  5. Add a `--dry-run` flag for CI testing without actually installing.

---

## `scripts/android/keep-adb-reverse.ps1` (Lines 1–12 of 12)

- **Purpose:** This PowerShell script maintains a persistent ADB reverse port forwarding tunnel by repeatedly executing `adb reverse` in an infinite loop. It keeps the Metro bundler connection alive between the Android device and development machine.

- **Why We Use It:** ADB reverse tunnels can drop after device sleep, USB reconnection, or ADB server restarts. This polling loop ensures the tunnel remains active throughout the development session without manual intervention.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L4:** Parameter block defines `$IntervalSeconds` (default 2) for polling frequency and `$Port` (default 8081) for the Metro bundler port.
  - **L6:** Sets `$ErrorActionPreference = 'SilentlyContinue'` to suppress errors from `adb reverse` when device is temporarily unavailable.
  - **L8–L11:** Infinite `while ($true)` loop executes `adb reverse "tcp:$Port" "tcp:$Port"` every `$IntervalSeconds` seconds. Pipes output to `Out-Null` to suppress verbose output. Uses `Start-Sleep` for the interval.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **ADB Command:** `adb reverse tcp:<port> tcp:<port>` — forwards device port to host port
  - **Protocol:** ADB reverse tunnel (TCP)

- **Strengths:**
  - L6: `SilentlyContinue` prevents error spam when device is disconnected.
  - L9: Configurable interval allows tuning for different network conditions.
  - Simple, focused single-purpose script.

- **Issues, Bugs & Risks:**
  - **L8:** Infinite loop with no exit condition — requires manual `Ctrl+C` termination.
  - **L9:** No error recovery — if ADB server crashes, the script keeps failing silently.
  - **L6:** `SilentlyContinue` may hide legitimate errors like ADB not being in PATH.
  - **General:** No graceful shutdown handling; abrupt termination may leave orphaned ADB processes.

- **Recommended Changes & Improvements:**
  1. Add a maximum retry count or timeout to prevent infinite running.
  2. Consider adding error logging for diagnostic purposes when `SilentlyContinue` is used.
  3. Add a `Ctrl+C` trap for clean shutdown and ADB tunnel cleanup.
  4. Log the first successful connection for user feedback.

---

## `scripts/android/plainExpoStart.js` (Lines 1–64 of 64)

- **Purpose:** This module provides argument normalization and routing logic for launching Expo development servers. It intercepts plain `expo start` commands and routes them through RTX5's custom launcher (`start-dev-client-usb.js`) which adds USB device detection and Expo Go compatibility.

- **Why We Use It:** RTX5 needs to override Expo's default CLI behavior to ensure consistent development workflows across different device types (USB, emulator, wireless). This module detects when a plain `expo start` is invoked and rewrites the arguments to use the USB launcher, while preserving explicit user intent (like `--go`, `--web`, or `--tunnel`).

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L2:** Imports `node:path` and `normalizeStartArgs` from `../expoStartOptions` for argument manipulation.
  - **L4–L7:** `normalizeExpoStartCommandArgv()` validates argv array and normalizes `start` command arguments using the shared normalizer.
  - **L9–L17:** `configureExpoGoStartEnvironment()` sets `RTX5_FORCE_RUNTIME_VERSION` environment variable when `--go` flag is present but `--dev-client` or `--web` are not. Uses `||=` for default assignment. Comment explains this prevents native fingerprint computation.
  - **L19–L43:** `getPlainExpoStartArgs()` filters argv to determine if plain startup should be rewritten. Returns `null` if: (1) not a `start` command, (2) has explicit runtime flags (`--go`, `--dev-client`, `--web`, `--ios`), (3) has unrecognized positional args (L34). Builds args array with alias mapping (`-p`→`--port`, etc.), detects host/tunnel options (L38–L40), and prepends `--go` with optional `--lan` default.
  - **L45–L61:** `routePlainExpoStart()` is the main entry point. Resolves paths, normalizes argv, configures environment, gets rewritten args, and requires the launcher script if conditions match. Logs message before launching.
  - **L63:** Exports all three functions for module consumers.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local argument transformation module.

- **Strengths:**
  - L5: Early return for non-`start` commands avoids unnecessary processing.
  - L13: Correctly preserves explicit `--dev-client`/`--web` flags.
  - L16: Uses `||=` to avoid overwriting existing environment variables.
  - L24: Comprehensive list of flags that bypass the plain-start routing.
  - L27: Whitelist approach for value options prevents argument injection.
  - L30–L33: Special handling for `--tunnel expo|ngrok` values.
  - L42: Defaults to `--lan` when no host specified, matching Expo's behavior.

- **Issues, Bugs & Risks:**
  - **L53:** `require('expo/package.json').version.split('.')[0]` assumes `expo` package exists and has a `version` field with semantic versioning.
  - **L34:** `if (!normalizedArgv[index].startsWith('-')) return null;` — positional arguments cause silent `null` return with no logging.
  - **L59:** `require(launcher)` uses dynamic require which may have caching issues if script is re-run.

- **Recommended Changes & Improvements:**
  1. Add debug logging when `getPlainExpoStartArgs` returns `null` for unexpected argument combinations.
  2. Add validation that `expo/package.json` exists and has expected structure before accessing version.
  3. Consider using `require.resolve()` instead of path.join for launcher to handle module resolution edge cases.

---

## `scripts/android/run-android.js` (Lines 1–62 of 62)

- **Purpose:** This wrapper script around `expo run:android` performs environment validation, configures Gradle's `local.properties`, and spawns the Expo CLI with proper Android SDK and Java environment variables. It ensures the native Android build has all prerequisites before launching.

- **Why We Use It:** Native Android builds require correct SDK paths, Java configuration, and environment variables that vary by machine. This script provides a consistent entry point that validates the environment, gives clear error messages when prerequisites are missing, and ensures Gradle can find the Android SDK.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L14:** Documentation block explains this wraps `expo run:android`, verifies SDK/Java setup, writes `local.properties`, injects `ANDROID_HOME`/`JAVA_HOME`, and shows usage (`npm run android`).
  - **L16–L23:** Imports `spawn` from `child_process`, `path`, and destructures helper functions from `./androidEnv`: `buildAndroidEnv`, `ensureLocalProperties`, `formatDoctorReport`, `inspectAndroidEnv`.
  - **L25–L33:** Step 1 calls `inspectAndroidEnv(projectRoot)` to check SDK/Java setup. If `state.issues` has entries, formats and displays a doctor report, suggests running `npm run doctor:android`, and exits with code 1.
  - **L35–L36:** Step 2 calls `ensureLocalProperties(projectRoot, state.sdk.path)` to write Gradle's `local.properties` file pointing to the resolved SDK.
  - **L38–L46:** Step 3 builds environment via `buildAndroidEnv(process.env, state)`, resolves Expo CLI path using `require.resolve('expo/package.json')`, constructs args array with `'run:android'` plus any extra CLI flags, and spawns child process with `stdio: 'inherit'` for real-time output.
  - **L48–L56:** Step 4 handles child exit: if signaled, forwards the signal to current process (L51); otherwise exits with child's code (defaulting to 1 if undefined).
  - **L58–L61:** Error handler for spawn failures logs the error message and exits with code 1.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local build orchestration script.

- **Strengths:**
  - L29–L33: Pre-flight validation with actionable error messages.
  - L40: Uses `require.resolve` for portable Expo CLI path resolution.
  - L45: `stdio: 'inherit'` provides real-time Gradle output.
  - L50–L52: Proper signal forwarding for graceful termination.
  - L41: Forwards extra CLI arguments for flexibility.

- **Issues, Bugs & Risks:**
  - **L51:** `process.kill(process.pid, signal)` may not work correctly on Windows (signals are Unix-centric).
  - **L40:** Assumes `expo/package.json` exists; no error handling if `require.resolve` fails.
  - **L36:** No validation that `state.sdk.path` is valid before passing to `ensureLocalProperties`.

- **Recommended Changes & Improvements:**
  1. Add Windows-specific signal handling (use `SIGTERM` or process exit instead of signal forwarding).
  2. Add try/catch around `require.resolve('expo/package.json')` with a helpful error message.
  3. Validate `state.sdk.path` exists before writing `local.properties`.

---

## `scripts/android/setup-adb.ps1` (Lines 1–56 of 56)

- **Purpose:** This PowerShell script downloads, extracts, and installs Android SDK Platform-Tools (which includes ADB) to the standard Windows location. It also configures user environment variables (`ANDROID_HOME`, `ANDROID_SDK_ROOT`, `PATH`) so ADB is available globally.

- **Why We Use It:** Android development requires ADB (Android Debug Bridge) for device communication. This script provides a one-command setup for developers who haven't installed the Android SDK yet, ensuring consistent ADB availability across the team.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Sets `$ErrorActionPreference = 'Stop'` to halt on any error.
  - **L3–L6:** Constructs paths: `$sdkRoot` to `%LOCALAPPDATA%\Android\Sdk`, `$platformToolsDest` for platform-tools subfolder, `$tempZip` and `$extractDir` for temporary download/extraction.
  - **L8–L11:** Logs status and creates SDK root directory if it doesn't exist.
  - **L13–L15:** Downloads Platform-Tools ZIP from Google's official repository URL using `Invoke-WebRequest`.
  - **L17–L21:** Removes existing extract directory if present, then extracts ZIP using `Expand-Archive`.
  - **L23–L26:** Removes existing platform-tools directory (forces clean install), copies extracted platform-tools to SDK root.
  - **L28–L30:** Cleans up temporary files with `-ErrorAction SilentlyContinue` to avoid failures on already-deleted files.
  - **L32–L34:** Sets persistent user environment variables `ANDROID_HOME` and `ANDROID_SDK_ROOT` using `[Environment]::SetEnvironmentVariable()` with `'User'` scope.
  - **L36–L41:** Reads current user PATH, splits by semicolon, checks if platform-tools is already in PATH, appends if not using `SetEnvironmentVariable`.
  - **L43–L46:** Updates current session's environment variables for immediate use without requiring terminal restart.
  - **L48–L55:** Verifies `adb.exe` exists, runs `adb version` to confirm functionality, displays installation location. If verification fails, writes error.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Download URL:** `https://dl.google.com/android/repository/platform-tools-latest-windows.zip`
  - **Protocol:** HTTPS GET, ZIP archive response

- **Strengths:**
  - L1: Fail-fast with `Stop` error preference.
  - L18–L20: Removes existing extract directory before extraction to avoid conflicts.
  - L23–L25: Clean install by removing old platform-tools first.
  - L29–L30: `SilentlyContinue` for cleanup allows re-runs.
  - L38–L41: Checks for existing PATH entry before adding to avoid duplicates.
  - L44–L46: Updates both persistent and session variables for immediate and future use.
  - L49–L55: Post-install verification with `adb version` check.

- **Issues, Bugs & Risks:**
  - **L15:** `Invoke-WebRequest` without `-UseBasicParsing` may have issues on older PowerShell versions (though L15 includes it — good).
  - **L26:** `Copy-Item -Recurse` may fail if destination has locked files (e.g., ADB running).
  - **L13:** No checksum/signature verification for downloaded ZIP.
  - **L46:** Session PATH update prepends, but persistent PATH appends — inconsistent ordering.

- **Recommended Changes & Improvements:**
  1. Add a check for running ADB processes before attempting to remove existing platform-tools.
  2. Consider adding a `-Force` parameter to skip confirmation prompts for CI usage.
  3. Add SHA256 checksum verification for the downloaded ZIP file.
  4. Make PATH ordering consistent (prepend in both session and persistent).


---
<!-- chunk:m02-c004 in=9521 out=3615 verified=true -->

## `scripts/android/start-dev-client-usb.js` (Lines 1–379 of 379)
- **Purpose:** This script is the central development launcher for the RTX5 mobile application. It orchestrates the startup of the Expo/Metro bundler, configures network and connection modes (USB, LAN, or Tunnel), sets up necessary ADB port forwarding for USB development, pre-warms JS bundles for faster app loading, and renders a terminal QR code for easy device connection. It is designed to be invoked via various npm scripts (e.g., `npm start`, `npm run start:dev-client:usb`).
- **Why We Use It:** It provides a robust, automated development environment specifically tailored for the RTX5 trading app's complex requirements (native TCP bridges, custom dev clients, strict runtime version checks). By handling ADB reverse forwarding, Metro session reuse, and bundle pre-warming, it eliminates common developer friction points like "Metro not found" or slow initial app loads over USB.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–34:** Documentation header describing the script's purpose, usage, key CLI flags, and terminology (ADB reverse, Pre-warming, TTY).
  - **L35–46:** Module imports. Uses standard Node libraries (`child_process`, `fs`, `path`, `node:os`) and local utility modules (`expoStartOptions`, `existingMetroSession`, `terminalQr`, `ensureDeviceTcpBridge`, `ensureHostTcpBridge`, `androidEnv`).
  - **L56–61:** Environment inspection. Resolves the project root. Calls `inspectAndroidEnv` to detect Android toolchains and SDK versions. Parses CLI arguments to determine if the user wants to reuse a Metro session or force a restart.
  - **L63–68:** Validation. If not using Expo Go (i.e., using a custom dev client), it checks for Android environment issues. If issues exist, prints a "Doctor" report and exits, preventing a doomed startup.
  - **L70–80:** ADB Detection. Checks for ADB availability and lists connected devices. Detects if a USB device is available. Selects the appropriate connection mode (localhost/USB, LAN, or Tunnel) based on flags and available hardware.
  - **L82–102:** ADB Reverse Setup. Defines `ensureAdbReverse` to run `adb reverse tcp:<port> tcp:<port>`. This maps the phone's localhost to the development machine's Metro port, crucial for USB debugging.
  - **L104–120:** Connection Logic. If a USB device is present or forced, it attempts to set up ADB reverse. It includes retry logic to handle brief USB connection drops ("blips") and initializes native TCP bridges (`ensureDeviceTcpBridge`) required for the app's backend communication.
  - **L122–123:** Host Bridge. Initializes the laptop-side TCP bridge (`ensureHostTcpBridge`) to proxy traffic, essential for iOS simulators or LAN/Tunnel connections on Android.
  - **L125–138:** Expo Argument Assembly. Prepares arguments for the Expo CLI. Conditionally adds `--android` if running in localhost mode with a device connected, ensuring the correct platform is targeted.
  - **L140–182:** Metro Session Reuse. Checks for an existing, compatible Metro server. If `--restart` is used, it kills existing processes. Otherwise, it attempts to reuse a matching session to avoid redundant startups. If the existing session is incompatible or stale, it stops it and prepares to start a fresh one.
  - **L183–194:** Early Exit. If an existing session is successfully reused, it logs the event and returns. If `--reuse-only` was requested but no valid session exists, it throws an error.
  - **L196–202:** Patches. Attempts to load `@expo/ws-tunnel` and runtime patches. Fails silently to allow startup even if optional patches are missing.
  - **L204–211:** Metro Spawn. Locates the Expo CLI binary and spawns it using the current Node executable (`process.execPath`) for reliability on Windows. Configures stdio inheritance based on whether the terminal is interactive (TTY).
  - **L213–264:** Bundle Pre-warming. Defines `prepareBundles` to fetch JS bundles locally before the phone connects. It warms the cache for both Android and iOS (if applicable) to prevent timeouts on the first device scan. It handles "lazy" loading by warming Expo Router entry chunks.
  - **L266–300:** Startup Monitoring. If the terminal is non-TTY (e.g., inside an IDE), it manually watches stdout for readiness signals and prints a custom QR code (`watchStartupQr`). In TTY mode, it still pre-warms bundles but lets Expo handle its own QR output.
  - **L302–346:** USB Resilience. Implements a heartbeat (`setInterval`) for USB mode. Every 5 seconds, it checks if ADB reverse forwarding is still active. If the connection drops, it attempts to restore it and re-open the app (`openRecoveredUsbSession`), providing "self-healing" behavior for USB debugging.
  - **L348–371:** Cleanup & Exit. Registers handlers for the child process `exit` and `error` events. When Metro stops, it clears the QR watcher and the ADB heartbeat interval, then propagates the exit code or signal to the parent process.
  - **L374–379:** Execution. Invokes the `launch` function and catches any fatal startup errors, printing them and setting a non-zero exit code.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Uses `http://127.0.0.1:${port}` for local Metro bundle fetching.
  - Uses `adb reverse tcp:${port}` for ADB forwarding.
  - Generates deep links: `exp://` for Expo Go and `rtx5://` for Dev Clients.
- **Strengths:**
  - **Robust USB Handling:** The "self-healing" heartbeat mechanism (L329-346) significantly improves developer experience by automatically recovering from USB disconnects.
  - **Smart Reuse:** Logic to detect and reuse existing Metro sessions (L140-194) saves time during iterative development.
  - **Pre-warming:** Fetching bundles locally (L213-264) mitigates the common issue of the app timing out while loading large bundles over slow connections.
- **Issues, Bugs & Risks:**
  - **Global Side Effects:** The script executes top-level logic (L56-123) immediately upon import. While intended as a CLI entry point, this makes it difficult to unit test or import as a library.
  - **Error Swallowing:** The `catch` block in `prepareBundles` for lazy chunks (L258) returns `null` and ignores the error, which might hide underlying Metro configuration issues.
  - **Hardcoded Path Assumptions:** L206 assumes a standard `node_modules` structure (`path.join(..., 'bin', 'cli')`), which could break in pnpm/yarn PnP environments.
- **Recommended Changes & Improvements:**
  - Wrap the execution logic in a `main()` function to allow for better testability and to avoid side effects on import.
  - Add explicit error logging for failed lazy chunk pre-warming to aid in debugging Metro issues.

## `scripts/android/terminalQr.js` (Lines 1–89 of 89)
- **Purpose:** Provides utilities to render QR codes in the terminal for connecting mobile devices to the development server. It specifically addresses scenarios where the standard Expo CLI QR output is suppressed (e.g., in piped output or IDE terminals) by polling Metro's status and manually generating the QR code.
- **Why We Use It:** Essential for the "Start Dev Client" workflow. Standard Expo behavior hides the QR code when output is redirected; this module ensures developers always have a scannable code, even in complex IDE setups.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header documentation explaining the script's role in the RTX5 build process and its consumers.
  - **L16–17:** Imports `node:path` and `node:net` (for IP validation).
  - **L19–39:** `printProjectQr`:
    - **L20–24:** Resolves paths to locate the Expo CLI package and determine the SDK major version.
    - **L25:** Prints the "RTX5 - Scan this QR" header.
    - **L27–36:** Attempts to load the QR printing utility from `@expo/cli` (L29). If that fails (path change), it falls back to `qrcode-terminal` (L33). This defensive programming ensures QR codes work across different Expo versions.
    - **L37–38:** Prints the raw URL and a reminder about the SDK version.
  - **L41–86:** `watchStartupQr`:
    - **L44–45:** Accepts configuration: port, host type, project root, SDK version, and callbacks for reading manifests and printing.
    - **L46–50:** Manages state (`stopped`, `reading`) and defines a `stop` function to clean up the interval.
    - **L52–84:** Sets up an interval (`setInterval`) to poll for the Metro manifest.
    - **L53–55:** Uses the `reading` flag to prevent overlapping polls if a previous request is still processing (race condition prevention).
    - **L57–64:** Calls `readManifest`. Validates the manifest: ensures it belongs to the correct project root and matches the expected SDK version (crucial for Dev Clients).
    - **L66–70:** Validates the hostname. Ignores loopback addresses (`127.0.0.1`) when waiting for a LAN or Tunnel connection to ensure the QR code contains a reachable IP/Domain.
    - **L72–78:** Constructs the final deep link URL (`exp://` or `rtx5://`). Executes the `prepare` callback (for bundle pre-warming), stops polling, and prints the QR code.
    - **L79–83:** Catches polling errors (expected during startup) and resets the `reading` flag in `finally`.
  - **L88:** Exports `printProjectQr` and `watchStartupQr`.
- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - Generates `exp://` (Expo Go) and `rtx5://expo-development-client/` (Dev Client) URLs based on the manifest.
- **Strengths:**
  - **Defensive Fallbacks:** L27-36 implements a fallback chain for QR generation libraries, making the tool resilient to internal changes in the Expo CLI.
  - **Strict Validation:** L61-70 ensures the QR code is only printed when the manifest is fully ready and matches the specific project/SDK, preventing "stale" or "wrong app" QR codes.
- **Issues, Bugs & Risks:**
  - **Silent Failure:** The `catch` block at L79 is empty. If `readManifest` fails persistently (e.g., wrong port), the script loops silently without informing the user why the QR code isn't appearing.
  - **Infinite Loop Potential:** If the manifest never satisfies the conditions (e.g., project root mismatch), the interval runs forever.
- **Recommended Changes & Improvements:**
  - Add a retry limit or a maximum timeout to the polling loop to prevent infinite loops if the Metro server is misconfigured.
  - Log the validation failures (L62-70) in non-verbose modes to help debug why the QR code isn't showing up.

## `scripts/auto-document.mjs` (Lines 1–109 of 109)
- **Purpose:** A maintenance utility script that recursively scans the `src/` directory for TypeScript files (`.ts`, `.tsx`). It inserts a standardized, context-aware JSDoc header comment at the top of any file that is missing one, using the folder structure to infer the file's purpose.
- **Why We Use It:** Enforces code documentation standards across the codebase automatically. It reduces manual overhead for developers when creating new files and ensures a consistent look and feel for module descriptions.
- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Header documentation.
  - **L16–17:** Imports `fs/promises` and `path`.
  - **L20:** Defines the source directory (`src`).
  - **L22–38:** `getAllFiles`: Recursively traverses the directory structure.
    - **L25–30:** Uses `readdir` and `stat` to find files.
    - **L31–34:** Filters for `.ts` and `.tsx` extensions.
  - **L40–65:** `generateDoc`: Generates the comment content.
    - **L43–46:** Splits the relative path to analyze folder names.
    - **L48–61:** Uses conditional logic to assign descriptions:
      - `api` folder -> "REST HTTP API wrapper..."
      - `features/chart/plugins` -> "TradingView lightweight-charts plugin..."
      - `features` -> "UI routing screen..."
      - `components` -> "Reusable React Native UI component..."
      - `theme` -> "Global theming utility..."
      - `hooks` -> "Custom React hook..."
    - **L64:** Returns the formatted JSDoc block.
  - **L67–105:** `run`: Main execution logic.
    - **L69:** Gets the list of all TS/TSX files.
    - **L72–73:** Iterates through files and reads content.
    - **L76–81:** "Skip logic": Advances the index past leading empty lines or "use strict" directives to find the first real line of code.
    - **L85–91:** "Check logic": Skips files that already start with `/*` or `//` (existing documentation).
    - **L93–99:** "Injection logic": Generates the doc block and splices it into the lines array at the correct position (before the first code line). Writes the file back to disk.
    - **L100–101:** Logs progress and increments the counter.
    - **L104:** Prints summary statistics.
  - **L107–109:** Executes the `run` function and catches errors.
- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.
- **Strengths:**
  - **Context Awareness:** The `generateDoc` function (L40-65) provides meaningful descriptions based on architecture (e.g., distinguishing between API wrappers and UI components) rather than just generic placeholders.
  - **Safe Insertion:** L76-81 correctly handles files that might start with directives like `'use client'` or `'use strict'` (via the loop), ensuring the comment is inserted *after* directives but *before* imports/code.
- **Issues, Bugs & Risks:**
  - **Incomplete Directive Handling:** L79 checks for `"use strict";` but fails to handle modern React Native/Expo directives like `'use client';` or `'use expo-router';` (with single quotes). Files starting with these will likely get the comment inserted *below* the directive (if the loop doesn't catch it) or the logic might fail to identify the "first meaningful line" correctly if other directives exist.
  - **Destructive Operation:** The script modifies files in place. While it checks for existing `/*` comments, it assumes any file without them is "undocumented," which might overwrite specific headers if the format changes.
- **Recommended Changes & Improvements:**
  - Update L79 to use a regex or list to catch various directives (e.g., `/^(['"]use [a-z-]+['"];?)$/`).
  - Add a `--dry-run` flag to preview changes before writing to disk.


---
<!-- chunk:m02-c005 in=10272 out=8102 verified=true -->

# m02-c005 — Build, Dev, Verification & XPrem OTA Scripts (`scripts/`) — Phase 1: Mobile App Production Codebase

---

## `scripts/bundle-lightweight-charts.js` (Lines 1–355 of 355)

- **Purpose:** This is a build-time post-install script that reads the production browser bundle of the `lightweight-charts` library from `node_modules`, applies five targeted patches to fix known chart rendering and touch-interaction bugs on mobile WebViews (especially Android 7–10 System WebViews and iOS WKWebView), then wraps the result as a safe TypeScript string constant exported into `src/features/chart/rendering/lightweightChartsBundle.ts`. This enables offline injection of the TradingView chart library into React Native WebViews without requiring any CDN network access at runtime.

- **Why We Use It:** The app's candlestick chart runs inside a React Native `WebView` that operates in offline-first mode. Storing the chart library as a pre-escaped TypeScript string constant avoids runtime network requests and allows the Metro bundler to embed the library source directly into the app bundle. The script is triggered automatically via `npm install` (`postinstall` hook in `package.json`) and can also be run manually via `npm run bundle:charts`. The five patches exist because the upstream `lightweight-charts` v5.3.0 production bundle contains minified code that causes chart freeze, blank rendering, and scroll-stuck bugs on mobile platforms, requiring surgical string-level replacements and TypeScript AST-based ES2020 downleveling.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–15:** The block comment documents what the script does, when it runs, and how to invoke it. It explains the rationale for wrapping the library as a string constant (offline WebView injection) and lists two invocation methods: automatic via `postinstall` and manual via `npm run bundle:charts` or direct `node` invocation.

  - **L17–18:** Imports `fs` and `path` from Node.js standard library for filesystem operations and path resolution. These are CommonJS `require()` calls, consistent with the script running in a Node.js environment outside the React Native bundler.

  - **L20–28:** Defines `SOURCE` as the absolute path to the `lightweight-charts` standalone production JS file inside `node_modules`. Uses `path.resolve` relative to `__dirname` going up one level (`..` to project root), then into `node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js`. This is the input file that will be read and patched.

  - **L30–38:** Defines `TARGET` as the absolute path to the generated TypeScript output file at `src/features/chart/rendering/lightweightChartsBundle.ts`. This is where the final escaped string constant will be written.

  - **L40–44:** Graceful exit guard. If `SOURCE` does not exist (e.g., `lightweight-charts` hasn't been installed yet), the script prints a warning and exits with code 0 (success). This prevents errors during partial dependency installations or first-time setup.

  - **L46–51:** Reads the source file as UTF-8. Extracts the version number from the library's top banner comment using regex `/Lightweight Charts[™]?\s+v([\d.]+)/`. Falls back to `'unknown'` if the version can't be parsed. The version is used throughout for error messages and provenance tracking.

  - **L53–59:** **Patch 1 — Free leftward panning.** Defines `MAX_RIGHT_OFFSET_TARGET` and `MAX_RIGHT_OFFSET_REPLACEMENT`. The original minified function `dd()` returns `Math.min(2, ...)` which clamps rightward scroll offset to 2 candles max. The replacement changes this to `Math.max(this.P_/this.oc*3, this.P_/this.oc+60)`, allowing candles to scroll completely off the left edge without snapping back, while remaining smoothly pullable back from the left. The comment explains this enables free panning past the last 2 candles.

  - **L61–69:** **Patch 2 — Null fallback for `_internal_firstBar()`.** The original `Oa()` method returns `null` when `firstValue()` is null, which causes `Value is null` errors. The replacement adds a fallback: if `Hn(i,1)` returns null/undefined, it falls back to `this.qt.kh()` (the last bar). Uses explicit `null!==n&&void 0!==n` instead of `??` for ES2017 compatibility with older Android System WebViews (Chrome < 80).

  - **L71–85:** **Patch 3 — iOS WKWebView scroll-stuck fix.** This is the most complex patch. The comment explains that upstream `MouseEventHandler` only binds `touchmove` and `touchend`, and `touchcancel` doesn't properly clear `_activeTouchId`/`_startPinchMiddlePoint`, causing permanent chart scroll freeze on iOS. The `TOUCH_START_TARGET` is the original minified `Fp()` method for `touchstart`. The `TOUCH_START_REPLACEMENT` introduces a new `_rtx5CancelTouch(t)` method that cleanly unwinds touch/pinch/scroll state on `touchcancel`, modifies `Fp()` to detect single-finger touch starts when `_activeTouchId` is already set (self-healing), binds `touchcancel` on both target and `documentElement`, and properly removes the cancel listener during cleanup.

  - **L87–90:** **Patch 3a — `touchcancel` initialization.** Replaces the initial `touchcancel` event listener binding from `this.Sp.bind(this)` to `this._rtx5CancelTouch.bind(this)`, redirecting the initial touchcancel handler to the new clean-up method.

  - **L92–95:** **Patch 3b — Pinch end `touchcancel` binding.** Adds a second `touchcancel` listener on `this.Mp` that calls `this.Jp()` (cancel pinch state), ensuring pinch gestures are also cleaned up on `touchcancel`.

  - **L97–105:** **Patch 4 — Eliminate horizontal thumb-swipe dead zone.** The original code scales horizontal offset by 0.5 (`const t=.5*s`) to prioritize vertical scrolling. Since the chart WebView is non-scrolling (vertical panning is handled by `ChartWebViewHtml`), the replacement uses the raw horizontal value (`const t=s`) so thumb arcs scroll smoothly without a dead zone.

  - **L107–136:** Validation block. Checks that all six target patterns (`MAX_RIGHT_OFFSET_TARGET`, `FIRST_BAR_TARGET`, `TOUCH_START_TARGET`, `TOUCH_CANCEL_INIT_TARGET`, `PINCH_END_TARGET`, `TOUCH_DRAG_ANGLE_TARGET`) exist in the source before attempting replacement. If any pattern is not found, throws a descriptive error including the library version. This is a safety mechanism to detect version mismatches and prevent silent patch failures.

  - **L138–144:** Applies all six string replacements sequentially using `String.prototype.replace()`. Each `.replace()` call replaces the first occurrence of the target pattern with its replacement. The chain order is: max right offset → first bar → touch start → touch cancel init → pinch end → touch drag angle.

  - **L146–151:** **Patch 5 — ES2020 downleveling for legacy WebViews.** Comment explains that Lightweight Charts v5.3.0 ships optional chaining (`?.`) and nullish coalescing (`??`), which cause `SyntaxError` on Android 7/8/9/10 WebViews (Chrome 51-79). The `downlevelEs2020ForLegacyWebView` function is defined to downlevel these operators to ES2017 via TypeScript compilation.

  - **L152–158:** The function starts with an early return if the code doesn't contain `?.` or `??`. Attempts to `require('typescript')`; if TypeScript isn't available, returns the code unchanged (graceful degradation). Uses `try/catch` with empty catch (no error message) — relies on the early return being safe.

  - **L160:** Creates a TypeScript SourceFile from the code using `ts.ScriptTarget.Latest` and `ts.ScriptKind.JS`. The `true` parameter enables `setParentNodes` which is needed for AST traversal.

  - **L161–168:** Defines `isFnLike` helper that checks if an AST node is any function-like construct: `FunctionDeclaration`, `FunctionExpression`, `ArrowFunction`, `MethodDeclaration`, `ConstructorDeclaration`, `GetAccessorDeclaration`, or `SetAccessorDeclaration`. This is used to identify function boundaries for targeted patching.

  - **L170–191:** Defines `isLegacyIncompatibleNode` which checks if a single AST node directly contains legacy-incompatible syntax: `?.` or `?.` on property/element access or call expressions (L173-179, checking `questionDotToken`), `??` or `??=` binary expressions (L180-185, checking `QuestionQuestionToken`/`QuestionQuestionEqualsToken`), or optional catch binding `catch {}` without a variable declaration (L187-189, checking `!n.variableDeclaration` on `CatchClause`).

  - **L193–206:** Defines `containsDirectEs2020Op` which walks the AST starting from `root` but stops at nested function boundaries (L197: `if (n !== root && isFnLike(n)) return`). This ensures only directly-in-this-scope ES2020 operators are detected, not those in nested functions that will be handled separately.

  - **L208–240:** Defines `patchSpan` which wraps a code range in a temporary function, transpiles it to ES2017, then extracts just the transpiled body back. Two modes: `wrapAsExpr=true` wraps as `const __rtx5W=()=>${raw}` and extracts after the `=>` (L224-227); `wrapAsExpr=false` wraps as `function __rtx5W(){${raw}}` and extracts between braces (L229-232). Both modes normalize whitespace by splitting on newlines, trimming, filtering empty lines, and rejoining (L234-238). Each patch is recorded with `start`, `end`, and `replacement`.

  - **L242–254:** Defines `containsAnyEs2020Op` which recursively walks the entire subtree (no function boundary stopping) to check for any legacy-incompatible node. Used for verifying that no ES2020 syntax remains after patching.

  - **L256–302:** Defines `collectBodies` which recursively collects all function bodies that need patching. For function-like nodes with bodies: if the body is >50KB and is a Block, it's treated as the outer bundle IIFE — individual statements are iterated instead of reprinting the whole 200KB body (L259-272). For smaller function bodies, if `containsDirectEs2020Op` returns true, the body is transpiled and the patch is recorded (L274-298). The recursion continues via `ts.forEachChild` (L301).

  - **L303:** Calls `collectBodies(sf)` on the root SourceFile to populate the `patches` array.

  - **L305:** If no patches were needed, returns the original code unchanged.

  - **L306–310:** Sorts patches in reverse order by start position (L306), then applies them from end to beginning of the code (L308-310). This reverse-order application prevents offset invalidation — each patch's start/end coordinates remain valid because later patches don't shift earlier positions.

  - **L311–317:** Post-patch verification. Creates a new SourceFile from the patched code and checks for any remaining ES2020 operators using `containsAnyEs2020Op`. Throws a descriptive error if any are found, indicating the downleveling was incomplete.

  - **L318:** End of `downlevelEs2020ForLegacyWebView` function.

  - **L320:** Applies the downleveling function to `src`.

  - **L321–326:** Final safety check using regex and string includes. Checks if `?.` followed by a non-digit (`/\?\.(?!\d)/`) or `??` remains in the patched output. The comment explains that per ECMAScript spec, `?.5:0` is ternary `?` + `.5`, not optional chaining. Throws an error if any legacy operators remain.

  - **L327–328:** Validates the entire patched bundle parses as valid JavaScript using `new Function(src)`. This is a runtime syntax check that catches any transpilation errors.

  - **L330–333:** Step 3 — String escaping. Appends `\ntrue;` to the source (needed for React Native `injectJavaScriptBeforeContentLoaded` which warns on undefined results). Then `JSON.stringify` escapes the entire string into a safe TypeScript string literal.

  - **L335–341:** Constructs the output TypeScript module with a header comment (auto-generated warning, source version, regeneration command) and the exported constant `LIGHTWEIGHT_CHARTS_JS` typed as `string`.

  - **L343–351:** Step 4 — Idempotent write guard. Checks if the target file already exists with identical content. If so, logs "already up to date" and exits with code 0. This prevents Metro bundler and IDE file watchers from triggering unnecessary reloads on every `npm install`.

  - **L353–355:** Writes the output file and logs a success message with the version, source size in KB, and target filename.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a pure build-time script with no network calls.

- **Strengths:**
  - L40–44: Graceful handling of missing dependencies prevents crashes during partial installs.
  - L107–136: Comprehensive validation of all patch targets before replacement prevents silent patch failures on version mismatches.
  - L306: Reverse-order patch application is the correct technique for multiple non-overlapping replacements, preventing offset invalidation.
  - L311–317: Post-patch AST verification ensures no legacy syntax leaks through.
  - L321–326: The regex `/\?\.(?!\d)/` correctly distinguishes optional chaining (`?.`) from ternary-with-float (`?.5`).
  - L343–351: Idempotent write guard is a practical engineering optimization that prevents unnecessary Metro/IDE reload cycles.
  - L170–191: Thorough detection of all three legacy-incompatible syntax patterns (`?.`, `??`, optional catch binding).

- **Issues, Bugs & Risks:**
  - **L57, L67, L83, L88, L93, L103:** The minified target strings are extremely brittle — any change in the upstream `lightweight-charts` library's minification (even a patch version bump) will break these exact string matches. The error messages at L109, L114, L119, L124, L129, L134 include the version number, which helps diagnosis, but the script will fail hard rather than degrade gracefully.
  - **L152–158:** The empty `catch` block at L157 silently swallows the `require('typescript')` failure. If TypeScript is missing from `node_modules`, the ES2020 downleveling is silently skipped, potentially producing a bundle that crashes on Android 7–10. There should be a warning logged.
  - **L328:** `new Function(src)` can throw on invalid JS, but there's no `try/catch` wrapper with a user-friendly error message — the raw `SyntaxError` from V8 will propagate, which may confuse developers about the root cause.
  - **L138–144:** Uses `String.prototype.replace()` with string arguments (not regex), which only replaces the first occurrence. If the minified library contains duplicate patterns (unlikely but possible), only the first match is replaced, potentially leaving unpatched code.
  - **L260:** The 50KB threshold (`bodyLen > 50_000`) is a magic number with no explanation for why 50KB is the boundary between "outer IIFE" and "regular function body."

- **Recommended Changes & Improvements:**
  - Add a warning log inside the `catch` block at L157 so developers know TypeScript downleveling was skipped.
  - Wrap `new Function(src)` at L328 in a `try/catch` with a descriptive error message referencing the patch targets and library version.
  - Consider using regex patterns (with escaping) instead of exact string matching for patch targets, to tolerate minor minification changes between patch versions.
  - Document the 50KB threshold at L260 or make it a named constant.
  - Add an integration test that verifies the output file passes a minimum ES2017 syntax check (e.g., via `acorn` with `ecmaVersion: 2017`).

---

## `scripts/chart-position-controls-preview.ts` (Lines 1–105 of 105)

- **Purpose:** A developer preview script that generates standalone HTML files (`chart-dark.html`, `chart-light.html`, `chart-landscape.html`) inside `artifacts/chart-position-controls/` for visually inspecting on-chart position control pills (Buy/Sell, SL, TP, and Close chips) using synthetic EURUSD candle and position data. This enables visual QA of the chart overlay layout without requiring a broker login or physical phone.

- **Why We Use It:** The chart WebView component's position control overlays (SL/TP/Close action chips) are complex interactive elements that are difficult to test in isolation. This script provides a quick way to open the chart in a desktop browser and verify layout metrics (chip spacing, font sizes, within-plot bounds, surface-follows-text behavior) without full app deployment. It imports the actual production rendering code (`CH_HTML`, `buildChartOverlayPayload`, `resolveChartColorsForTheme`) to ensure the preview matches the real app's rendering pipeline.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–19:** Block comment documenting the script's purpose, how to run it (`node ./scripts/run-tsx-cli.js scripts/chart-position-controls-preview.ts`), and key terminology (SL, TP, overlay payload, M1 timeframe). This serves as developer documentation for the preview tool.

  - **L21–25:** Imports: `mkdirSync` and `writeFileSync` from `node:fs` for file operations; `resolve` from `node:path` for path construction; `CH_HTML` from the chart WebView HTML template; `buildChartOverlayPayload` from the overlay payload builder; `resolveChartColorsForTheme` for theme-aware chart colors. These are the actual production modules used by the mobile app, ensuring the preview is faithful to the real rendering.

  - **L27–29:** Comment explains the step creates the output folder and generates 120 synthetic 1-minute EURUSD candles. `directory` is set to `artifacts/chart-position-controls` (relative to project root). `mkdirSync` with `{recursive:true}` creates the directory if it doesn't exist. Uses compact single-line formatting (L29) for the directory creation.

  - **L30–31:** `context` is set to a mock broker identifier string `'mock-broker:mock-account:EURUSD:M1'`. `now` is computed as the current time floored to the nearest minute (`Math.floor(Date.now()/60000)*60`), providing a stable timestamp for candle generation.

  - **L32–36:** Generates 120 synthetic candles using `Array.from` with index-based sine/cosine wave patterns. Each candle has: `open` (L33: base price 1.0842 with sine wave oscillation and slight upward drift), `close` (L34: offset from open by cosine), `high` (L35: max of open/close + 0.00008), `low` (L35: min of open/close - 0.00007), `volume` (always 1), and `time` (L35: `now - (119-index)*60` for sequential 1-minute intervals). The wave patterns create visually realistic-looking price action for preview purposes.

  - **L38–40:** Loop over `['dark','light']` themes. `resolveChartColorsForTheme` is called with `undefined` (no custom colors), `'custom'` (mode), and a boolean for dark/light theme detection. This resolves the actual color palette used by the mobile app.

  - **L42–44:** Creates two mock position objects: Buy order (id `81001`, volume 0.003, with SL at 1.08405 and TP at 1.0849) and Sell order (id `81002`, volume 0.02, without SL/TP). Uses `as const` for type narrowing on the `side` property. These simulate realistic open trades for testing both positioned and unpositioned control chip layouts.

  - **L46–49:** Calls `buildChartOverlayPayload` with chart configuration: symbol `EURUSD`, empty candles array (candles are injected separately), the mock positions, theme colors, sell color `#ef5350`, account currency `USD`, 5 price digits, 0.001 volume step, position control scope with mock identifiers, `showOnChart` flags for all control types (buyTrade, sellTrade, slTpLevels), and `allowPositionStopDragging: true`.

  - **L50:** Maps candles to add `color` property based on candle direction: `colors.candlesUptrend` for bullish (close >= open) and `colors.candlesDowntrend` for bearish candles.

  - **L51–53:** Constructs chart options object: solid background color, foreground text color, 11px font size, hidden grid lines, visible right price scale with 70px minimum width, hidden left price scale, visible time scale with no seconds, and custom theme colors.

  - **L55–93:** Injects a mock WebView bridge script via template literal. Key behaviors:
    - L56–58: Sets up `window.mockMessages` array and `window.ReactNativeWebView.postMessage` mock.
    - L59–60: On `CHART_READY` message, calls `setChartOverlays` with the payload and context, `setLivePriceLine`, `setCandleCountdownTimeframe`, `setCandleCountdownActive`, and updates `document.title`.
    - L63–84: After a 1-second timeout, queries all `[data-rtx5-position-control]` elements and measures layout metrics: checks for TP/SL/Close buttons, verifies value span exists, tests surface width with added text (surface-follows-text validation), measures chip gaps, font sizes for value/chip/side spans, and checks if labels are within the plot area bounds.
    - L85: Stores layout check results in a `data-position-layout-checks` attribute on `document.body`.
    - L88: On `CHART_POSITION_ACTION` message, updates position control state to `success`.
    - L90–91: Calls `setDisplayDecimals(5)`, `setBrokerPriceStep(0.00001)`, and `initChart` with the chart options, candle data, and mock configuration.
    - L92: Sets up error handler that updates `document.title` on any JS error.

  - **L95–101:** Writes the HTML files. For both themes, writes `chart-${theme}.html` with inline CSS for 390x740px portrait dimensions and the setup script injected before `</body>`. For the dark theme only, also writes `chart-landscape.html` with 844x390px landscape dimensions. Uses `CH_HTML.replace()` to inject styles into `</head>` and the setup script into `</body>`.

  - **L103–105:** Prints the output directory path to stdout so developers know where to find the generated HTML files.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a standalone development preview tool with no network calls.

- **Strengths:**
  - L23–25: Imports actual production modules (`CH_HTML`, `buildChartOverlayPayload`, `resolveChartColorsForTheme`) ensuring the preview faithfully represents the real app's rendering.
  - L29: Uses `mkdirSync` with `{recursive:true}` for safe directory creation.
  - L42–44: Mock positions include both buy and sell scenarios, testing different control chip configurations (with and without SL/TP).
  - L55–93: The injected mock bridge script provides comprehensive layout verification including chip gaps, font sizes, and within-plot bounds checking.
  - L95–101: Generates multiple viewport previews (portrait and landscape) for responsive layout testing.

- **Issues, Bugs & Risks:**
  - **L29:** Single-line formatting (`const directory=resolve(...)`) is inconsistent with TypeScript conventions and reduces readability. This appears to be minified or compressed code style.
  - **L29:** The output directory `artifacts/chart-position-controls` is relative to the current working directory, not to the project root. If the script is run from a different directory, files will be created in an unexpected location.
  - **L30:** The `context` variable is declared but only used in the template literal at L60, L61, and L91. This is fine for a preview script but could cause confusion if the script is extended.
  - **L96:** The inline CSS uses `!important` flags (`width:390px!important;height:740px!important`) which may conflict with the base `CH_HTML` styles if they also use `!important`.
  - **L98–100:** The landscape preview is only generated for the dark theme (`if(theme==='dark')`), which is an intentional choice but may surprise developers expecting both themes in landscape.
  - **L104:** `console.log(directory)` prints the path without context (e.g., "Preview files saved to:"). A more descriptive message would improve developer experience.

- **Recommended Changes & Improvements:**
  - Make the output directory path relative to the project root (e.g., `resolve(__dirname, '..', 'artifacts', 'chart-position-controls')`) to avoid CWD dependency.
  - Improve the console.log message at L104 to include a description like "Preview files saved to: ${directory}".
  - Consider generating landscape previews for both themes unless there's a specific reason to only test dark mode in landscape.
  - Add a comment explaining why only the dark theme gets a landscape preview, if intentional.
  - Consider adding a package.json script entry (e.g., `"preview:chart-controls"`) for easier invocation.

---

## `scripts/eas-update.js` (Lines 1–112 of 112)

- **Purpose:** A safe release wrapper for publishing Over-The-Air (OTA) JavaScript updates via Expo Application Services (EAS Update). It blocks accidental overrides of protected flags (branch, channel, environment, platform, runtime-version), validates EAS environment variables, prints release context, and runs native-change safety checks to prevent incompatible JS bundles from being pushed to existing installed apps.

- **Why We Use It:** This script enforces organizational policies around OTA updates to prevent accidental production deployments, misconfigured channels, or incompatible native/JS version mismatches. It provides a controlled interface with three channels (`preview`, `staging`, `production`), automatic flag protection, and safety checks that run before the actual EAS update is published. The script is invoked via npm scripts like `npm run update:preview`, `npm run update:staging`, or `npm run update:prod`.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–25:** Shebang line (`#!/usr/bin/env node`) and block comment documenting the script's purpose, usage examples, and key environment variables (`RTX5_OTA_BASE_REF` for native-change diff base, `CI` for non-interactive mode).

  - **L27–28:** Imports `spawnSync` from `node:child_process` for synchronous subprocess execution, and `path` from `node:path` for path construction.

  - **L30–33:** Step 1 — Channel validation. `CHANNELS` is a Set containing valid channels: `"preview"`, `"staging"`, `"production"`. The first command-line argument (`process.argv[2]`) is read, and `"prod"` is normalized to `"production"` as shorthand.

  - **L35–38:** Validates that the channel is in the allowed set. If invalid, prints a usage message and exits with code 1. This prevents typos or invalid channel names.

  - **L40–41:** Step 2 — Flag protection setup. `updateArgs` is initialized with the base EAS update command: `["update", "--channel", channel, "--environment", channel, "--platform", "all"]`. The channel is used for both `--channel` and `--environment` flags, and `--platform all` targets all platforms (iOS, Android, Web).

  - **L42–50:** Reads additional arguments from `process.argv.slice(3)`. Defines `protectedFlags` array containing flags that callers cannot override: `--branch`, `--channel`, `--environment`, `--platform`, `--runtime-version`. These flags are controlled by the script to enforce policy.

  - **L51–59:** Checks if any extra argument matches or starts with a protected flag (e.g., `--branch` or `--branch=main`). If a protected override is detected, prints an error message explaining that the script owns channel/environment/platform/runtime policy, and exits with code 2. This prevents accidental policy violations.

  - **L61:** Appends all extra (non-protected) arguments to `updateArgs` for passthrough to the EAS CLI.

  - **L63–67:** Constructs the environment object for child processes. Spreads `process.env` and sets `CI` to `process.env.CI || "1"` to ensure EAS CLI runs non-interactively unless the caller explicitly overrode `CI`.

  - **L69–84:** Defines `runNodeScript` helper function that synchronously runs a Node.js script with the given path and args, inheriting stdio. If the script errors, logs the error and exits with code 1. If the script exits with a non-zero status (using `?? 1` fallback for undefined status), exits with that status. This is used to run preflight checks before the actual update.

  - **L86–89:** Step 3 — Preflight checks. Constructs the path to the `ota` subdirectory. Runs `check-eas-env.js` with the channel as argument (validates EAS environment variables). Runs `print-update-context.js` with `--channel` flag (prints release context summary). Both checks use `runNodeScript` which will abort on failure.

  - **L91–97:** Conditional native-change safety check. If the channel is `"production"` OR `RTX5_OTA_BASE_REF` environment variable is set, runs `check-ota-safety.js` (checks for native code changes that would require a full app rebuild). Otherwise, logs a warning that the safety check was skipped for non-production updates without `RTX5_OTA_BASE_REF`.

  - **L99–104:** Step 4 — EAS CLI wrapper invocation. Constructs the path to `run-eas-cli.js` wrapper script. Spawns it synchronously with all the update args (base + extra), using the same environment and inheriting stdio.

  - **L106–111:** Error handling and exit propagation. If the EAS CLI wrapper errors, logs the error and exits with code 1. Otherwise, exits with the wrapper's exit status (defaulting to 1 if undefined), propagating the EAS CLI's exit code to the calling process.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This script is a local wrapper that invokes other scripts and the EAS CLI; the actual EAS API calls are made by the external EAS CLI tool.

- **Strengths:**
  - L31–33: Channel normalization (`prod` → `production`) provides user-friendly shorthand while maintaining strict validation.
  - L44–59: Protected flag enforcement prevents accidental policy violations like manually overriding channel or runtime-version.
  - L51–53: The `some()` check handles both `--flag` and `--flag=value` formats, covering common CLI argument patterns.
  - L66: Defaults `CI` to `"1"` for non-interactive execution, with explicit override capability.
  - L70–84: The `runNodeScript` helper provides consistent error handling and exit code propagation for all preflight checks.
  - L91–97: Conditional safety check based on channel and environment variable provides flexible policy enforcement.
  - L111: Exit code propagation ensures the calling process (e.g., CI/CD pipeline) receives the correct success/failure status.

- **Issues, Bugs & Risks:**
  - **L41:** The `--environment` flag is set to the same value as `--channel`. This assumes EAS Update's environment concept maps 1:1 to the channel, which may not be true for all EAS configurations. If the EAS project uses different environment naming, this could cause deployment failures.
  - **L41:** `--platform all` targets all platforms, but there's no validation that the EAS project is configured for all platforms. If the project only targets iOS or Android, this could cause errors.
  - **L52:** The protected flag check uses `arg === flag || arg.startsWith(`${flag}=`)`, which doesn't handle edge cases like `--channelfoo` (would match `--channel=` prefix check incorrectly). A more precise check like `arg === flag || arg.startsWith(flag + '=')` would be safer.
  - **L81:** Uses `result.status ?? 1` which defaults to 1 if status is undefined. This is defensive, but if `spawnSync` fails to start the process, `result.status` would be null/undefined, and the error would be masked as exit code 1 rather than a process spawn error.
  - **L94–97:** The warning message for skipped safety checks is helpful, but there's no way to enforce that the safety check runs in CI/CD pipelines. A malicious or careless developer could set `RTX5_OTA_BASE_REF` to an empty string to bypass the check.
  - **L100–104:** The EAS CLI wrapper path is hardcoded to `run-eas-cli.js` in the same directory. If the wrapper script is moved or renamed, this will fail silently with a generic error.

- **Recommended Changes & Improvements:**
  - Add validation that `--platform all` is compatible with the EAS project configuration, or make the platform configurable via environment variable.
  - Improve the protected flag check at L52 to use exact matching: `arg === flag || arg.startsWith(flag + '=')` to avoid false positives on flags like `--channelfoo`.
  - Add explicit handling for `result.status === null` (process spawn failure) vs `result.status === 1` (script exit) to provide better error messages.
  - Consider adding a CI/CD validation step that fails if `RTX5_OTA_BASE_REF` is set but the safety check is skipped.
  - Add a comment explaining the relationship between `--channel` and `--environment` flags, and whether they should always be the same value.
  - Consider adding a `--dry-run` flag for testing the update configuration without actually publishing.


---
<!-- chunk:m02-c006 in=10168 out=6451 verified=true -->

## `scripts/expoStartOptions.js` (Lines 1–176 of 176)

- **Purpose:** This module is a pure configuration helper for starting Expo/Metro in the RTX5 mobile development workflow. It normalizes CLI flags (particularly PowerShell-style single-dash long flags), validates mutually exclusive options, extracts the Metro port, determines the connection mode (USB localhost, LAN Wi-Fi, or tunnel), and selects the correct Wi-Fi IPv4 address for LAN mode when multiple network interfaces exist (e.g., Ethernet + Wi-Fi + VPN adapters on a developer laptop).

- **Why We Use It:** Expo's default startup flow can fail on developer laptops that have multiple network adapters, causing Metro to advertise the wrong IP in the QR code. This module encapsulates all the flag normalization and network interface selection logic into a testable, importable module (consumed by `scripts/android/start-dev-client-usb.js` and tested by `tests/startup/expoUsbStart.test.ts`). The separation of concerns allows the startup script to compose these helpers without duplicating validation logic.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–22:** JSDoc-style header block documenting the file's purpose, how it is used (imported by `scripts/android/start-dev-client-usb.js`), and the key environment variables it reads/sets (`RCT_METRO_PORT`, `RTX5_FORCE_RUNTIME_VERSION`, `EXPO_OFFLINE`, `REACT_NATIVE_PACKAGER_HOSTNAME`). This is excellent documentation practice for a configuration module.
  - **L24–47:** `SINGLE_DASH_LONG_FLAGS` is a `Set` containing all known single-dash long flag names (e.g., `-tunnel`, `-lan`, `-port`). These are the flags that PowerShell users might pass with a single dash instead of the standard double dash. The set serves as a lookup table for the normalization function below.
  - **L49–57:** `CLI_VALUE_OPTIONS` is a `Set` of flags that expect a following value argument (e.g., `--port`, `--host`, `--scheme`, `--private-key-path`). This is used by `normalizeStartArgs` to know when the next argument is a value rather than another flag.
  - **L59–68:** `normalizeSingleDashLongFlag(arg)` converts PowerShell-style single-dash long flags (`-tunnel`) to double-dash form (`--tunnel`). It first checks if the argument is a string starting with `-` but not `--`. Then it checks two cases: the argument is a known single-dash flag exactly, or the argument contains `=` and the prefix before `=` is a known flag. Returns the original argument unchanged if none of the conditions match.
  - **L70–92:** `normalizeStartArgs(rawArgs)` iterates through raw CLI arguments, normalizing each one using `normalizeSingleDashLongFlag`. It handles the `--` separator (L76–79) by pushing all remaining arguments verbatim (standard Unix convention). It tracks `expectValue` state (L73, L80–83, L87–89) so that values following value-bearing flags (like `--port 8081`) are not incorrectly normalized.
  - **L94–139:** `createExpoStartOptions(extraArgs, baseEnv, sdkVersion)` is the main factory function. 
    - L96: Normalizes extra args first.
    - L98–101: Validates mutual exclusivity of `--go` and `--dev-client`, throwing if both are present.
    - L104: Strips launcher-managed flags (`--go`, `--dev-client`, `--offline`) from the args used for downstream processing.
    - L105–108: Detects tunnel mode from multiple possible flag representations (`--tunnel`, `--tunnel=`, `--host=tunnel`, `--host tunnel`).
    - L109–114: Extracts the Metro port from `--port <value>` or `--port=<value>` syntax, falling back to `baseEnv.RCT_METRO_PORT` then 8081. Validates the port is a valid integer 1–65535.
    - L115–117: Rejects the combination of tunnel mode and `--offline` since tunnel requires online connectivity.
    - L119–129: Clones `baseEnv` (never mutating the caller's object). Sets `EXPO_OFFLINE` and `RTX5_FORCE_RUNTIME_VERSION` conditionally for Expo Go mode. The `||=` on L125 means it only sets the runtime version if not already set, preserving any caller-provided override. The `??=` on L128 only sets `EXPO_OFFLINE` if not already defined.
    - L131–138: Returns a structured result with `useExpoGo`, `port`, `env`, `args` (the final argument array), and `hasExplicitHost` (whether the user explicitly requested a specific host mode).
  - **L141–168:** `selectConnectionOptions(startOptions, usbDeviceAvailable, interfaces)` determines the final connection mode.
    - L144–152: Resolves `hostType` using a priority chain: explicit `--tunnel` > `--lan` > `--localhost` > `--host=` inline > `--host` next-arg > USB device available ? `localhost` : `lan`. This cascade handles every possible way the user can specify a host.
    - L155–166: In LAN mode, filters network interfaces for Wi-Fi adapters using a regex pattern (`/wi[\s-]?fi|wireless|wlan/i`) that matches common interface naming conventions across platforms. Filters out internal addresses and link-local (169.254.x.x) addresses. Only sets `REACT_NATIVE_PACKAGER_HOSTNAME` if exactly one Wi-Fi address is found (L165), avoiding ambiguity when multiple Wi-Fi adapters exist.
    - L167: Returns `hostType`, `hostArg` (null if the user already specified an explicit host), and the potentially augmented `env`.
  - **L170–175:** Module exports the four public functions: `createExpoStartOptions`, `selectConnectionOptions`, `normalizeSingleDashLongFlag`, and `normalizeStartArgs`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local configuration helper with no network calls.

- **Strengths:**
  - L24–47: The `SINGLE_DASH_LONG_FLAGS` set is comprehensive and well-documented, covering all common Expo CLI flags.
  - L119–120: Environment is cloned with spread operator (`{ ...baseEnv }`), preventing mutation of the caller's environment object — a critical safety property for a configuration helper.
  - L125: Uses `||=` for `RTX5_FORCE_RUNTIME_VERSION` to avoid overwriting an already-set value, which is the correct idempotent pattern.
  - L144–152: The host type resolution cascade is exhaustive and handles all possible flag formats.
  - L159–164: The Wi-Fi interface detection uses a platform-agnostic regex and filters out link-local addresses, which is essential for VPN-heavy developer environments.

- **Issues, Bugs & Risks:**
  - L111: The port extraction logic `args.find((arg) => arg.startsWith('--port='))` followed by `inlinePort.slice(7)` assumes exactly 7 characters before the `=` sign (`--port=`). This is correct but fragile if the flag name ever changes.
  - L62: `normalizeSingleDashLongFlag` returns `-${arg}` which produces `--tunnel` from `-tunnel`. This is correct but the comment on L59 says "e.g. `-tunnel` -> `--tunnel`" without explicitly showing the double-dash result for the `=` case (L64–65).
  - L147–152: The host type resolution uses a ternary chain that is deeply nested. While functional, it is harder to read and maintain than a sequential if/else chain.

- **Recommended Changes & Improvements:**
  - Consider extracting the host resolution logic into a separate helper function with clear sequential checks rather than a deeply nested ternary chain at L147–152.
  - Add JSDoc type annotations to the exported functions for better IDE IntelliSense support.

---

## `scripts/ota/assemble-compatible-release.js` (Lines 1–128 of 128)

- **Purpose:** This script assembles a compatible OTA release by copying the latest JavaScript/TypeScript application code into an isolated git worktree (under `.codex-tmp/`). It ensures backward compatibility with older installed native binaries by preserving native icon/splash PNGs from the baseline, rewriting optional native module imports (e.g., `expo-document-picker`, `expo-clipboard`) to a safe fallback shim (`nativeFeaturesUnavailable.ts`), removing stale files, and producing a SHA-256 audit report (`--evidence`).

- **Why We Use It:** In an OTA delivery model, older app versions installed on users' phones may not have native modules that were added after their binary was built. This script bridges the gap by assembling a release bundle that strips out or shims unsupported native capabilities, ensuring that the OTA update is safe to deliver to all installed versions regardless of their native binary baseline.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Shebang line for Node.js execution (`#!/usr/bin/env node`).
  - **L3–27:** Extensive JSDoc header documenting the script's purpose, CLI usage (`--destination`, `--evidence`), and glossary of terms (worktree, shim, SHA-256). This is excellent for onboarding new developers.
  - **L29–33:** Comments explain the purpose ("Sync the actual local application into a reviewed native-baseline worktree"). Imports `fs`, `path`, and `crypto` modules using the modern `node:` prefix.
  - **L35–45:** Step 1: CLI flag parsing and safety boundary enforcement.
    - L36: Resolves `source` as the repo root (two levels up from `scripts/ota/`).
    - L37: `repository` is the parent of `source` (the monorepo root).
    - L38–39: Extracts CLI arguments using a simple `arg()` helper that finds a flag name and returns the next argument.
    - L40: Throws if `--destination` or `--evidence` are missing — required arguments with no defaults.
    - L41: Resolves `destination` to a real path (resolves symlinks).
    - L42: Resolves `evidence` path.
    - L43: Constructs `taskRoot` as `.codex-tmp/` under the repository root.
    - L44: **Critical safety check**: Validates that `destination` starts with `taskRoot`, has basename `rtx5-app`, is not equal to `source`, and that `evidence` also starts with `taskRoot`. This prevents the script from overwriting the main repository.
    - L45: Verifies the destination is inside a git worktree (`.git` exists in the destination or its parent).
  - **L47–55:** Step 2 setup: Defines the `nativeAssets` set (icon PNGs that must be preserved from the baseline), `optionalPackages` set (native modules that need shimming), and `shim` path. Defines the `hash()` helper and initializes `inventory` and `adaptations` arrays for the audit report.
  - **L57–64:** `files(directory)` recursively collects all regular files in a directory, returning an empty array if the directory doesn't exist. Uses `readdirSync` with `withFileTypes: true` for efficient directory traversal.
  - **L66–118:** Main sync loop over `['app', 'src', 'tests', 'scripts', 'assets']`:
    - L67–69: Computes origin and target paths for each folder.
    - L70: Tracks `included` files to know which baseline files to preserve.
    - L73–109: For each file, checks if it's a native asset in the assets folder (L76, skip if so). For `.ts`/`.tsx` files in `src`/`app`, performs import rewriting (L81–105):
      - L83–89: Replaces `import('expo-clipboard')` style dynamic imports of optional packages with imports from the shim module.
      - L92–97: Also handles type-only imports (`import type ... from 'expo-document-picker'`).
      - L98–101: Records adaptations for the audit report.
      - L103–104: **Fail-hard check**: After shimming, verifies no unguarded optional native imports remain (excluding type-only imports).
    - L106–108: Creates output directories, writes the file, and records SHA-256 hashes in the inventory.
    - L111–117: Prunes stale files from the target that no longer exist in the source. L115 validates the file path stays within the destination directory.
  - **L120–127:** Step 3: Copies top-level config files (`.env`, `.env.example`, `tsconfig.json`) and writes the JSON evidence report with all inventory, adaptations, native assets retained, and timestamp. L127 logs a summary with counts of copied files, identical files, and adapted files.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local file system operation script.

- **Strengths:**
  - L44: Thorough safety validation prevents the script from accidentally overwriting the main repository or escaping the `.codex-tmp/` boundary.
  - L83–104: The import rewriting logic handles both runtime imports and type-only imports, with a fail-hard check (L103–104) that throws if any optional native import slips through unshimmed.
  - L115: Validates that deletion paths stay within the destination directory, preventing path traversal attacks.
  - L108: Records both `localSHA256` and `releaseSHA256` for every file, enabling audit trail verification of what was copied vs. adapted.

- **Issues, Bugs & Risks:**
  - L39: The `arg()` helper uses `args.indexOf(name) + 1` which could return `undefined` if the flag is the last argument with no value. However, L40's required-argument check partially mitigates this for `--destination` and `--evidence`.
  - L83: The regex `/(import|require)\('(expo-[a-z-]+)'\)/g` only matches single-quoted imports. Double-quoted imports (`import("expo-clipboard")`) would not be caught.
  - L86: `shimImport` computation uses `path.relative` which may produce unexpected results if the file structure is deeply nested or uses Windows paths. The `.replace(/\\/g, '/')` handles Windows but the relative path computation could break with symlinks.
  - L92: The type-only import regex only handles `expo-document-picker` specifically, not other optional packages like `expo-clipboard` or `expo-sensors`. This could miss type-only imports from other optional packages.
  - L111–117: The deletion loop checks `included.has(relative)` but `included` is populated in the copy loop above. If the copy loop encounters an error and exits early, some files might not be in `included`, potentially causing stale files to not be cleaned up.

- **Recommended Changes & Improvements:**
  - L83: Extend the regex to handle both single and double quotes: `/(import|require)\('([^']+)'\)/g` and `/(import|require)\("([^"]+)"\)/g`.
  - L92: Generalize the type-only import handling to cover all optional packages, not just `expo-document-picker`.
  - Add error handling around the file copy loop to ensure cleanup is not skipped on partial failures.

---

## `scripts/ota/check-eas-env.js` (Lines 1–134 of 134)

- **Purpose:** This is a preflight gate script that queries Expo Application Services (EAS) for the configured environment variables in a specific remote environment (`preview`, `staging`, or `production`). It verifies two critical conditions before any OTA update is published: (1) all required `EXPO_PUBLIC_*` environment variables exist in the EAS environment, and (2) the public guest demo account contract values match expected defaults (broker ID `yo4x`, specific API URLs, etc.).

- **Why We Use It:** OTA updates can be published to production without a full app store review cycle. This script acts as a safety gate to prevent publishing an update that references missing or incorrect environment variables, which would cause runtime errors on user devices (e.g., broken charts, missing legal links, incorrect demo account behavior). It is invoked both manually (`npm run ota:check-env`) and automatically from `scripts/eas-update.js`.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Shebang line for Node.js execution.
  - **L3–23:** JSDoc header explaining the script's purpose, usage (`npm run ota:check-env -- production`), and key environment variables (`EAS_ENVIRONMENT`, `EXPO_PUBLIC_APP_ENV`).
  - **L25–27:** Imports `fs`, `path`, and `spawnSync` from `node:child_process` using modern `node:` prefix.
  - **L29–36:** Step 1: Loads the pinned EAS CLI toolchain path from `WORKSPACE_TOOLCHAIN.json` (three levels up from `scripts/ota/`). Reads the toolchain JSON, resolves paths to the repository root, the JavaScript toolchain directory, and the `eas-cli` package. Extracts the environment name from `process.argv[2]`, `EAS_ENVIRONMENT`, or `EXPO_PUBLIC_APP_ENV`. Defines allowed environments as a `Set` of `['preview', 'staging', 'production']`.
  - **L38–41:** Validates the environment name is in the allowed set; exits with code 1 if not.
  - **L43–61:** Defines `requiredNames` — the complete list of `EXPO_PUBLIC_*` environment variables that must exist in EAS for OTA builds. Includes `EXPO_PUBLIC_APP_ENV`, API base URLs, demo broker configuration, legal URLs, candle history configuration, and broker SL/TP capabilities. Comments on L54–55 and L58–59 explain why each group of variables is critical.
  - **L63–73:** Step 2: Verifies the pinned `eas-cli` package exists at the expected path (L64–67) and that its version matches `WORKSPACE_TOOLCHAIN.json` (L69–73). This prevents version drift between the toolchain specification and the actual installed CLI.
  - **L75–94:** Step 3: Resolves the `eas-cli` entry point and spawns it synchronously with `env:list --environment <env>`. Handles `result.error` (L86–89) and non-zero exit status (L91–94) with appropriate error messages.
  - **L96–112:** Step 4: Parses the EAS output line-by-line, extracting `KEY=VALUE` pairs using regex `/^([A-Z0-9_]+)=(.*)$/`. Checks for missing required variables and exits with code 2 if any are missing, printing each missing variable name.
  - **L114–131:** Step 5: Verifies the demo contract values match expected defaults: `EXPO_PUBLIC_DEMO_API_BASE_URL` must be `http://127.0.0.1:18404/api/v1`, `EXPO_PUBLIC_ORRNN_DEMO_BROKER_ID` must be `yo4x`, `EXPO_PUBLIC_ORRNN_DEMO_INITIAL_BALANCE` must be `10000`, and `EXPO_PUBLIC_ORRNN_DEMO_ORIGIN_BROKER` must be `yo4x-mobile`. Exits with code 3 on any mismatch.
  - **L133:** Logs success message listing all required variable names that were found.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - References `http://127.0.0.1:18404/api/v1` as the expected demo API base URL (L116).
  - Uses `eas-cli` command: `env:list --environment <env>` (L79).
  - Exit codes: 1 (invalid environment/missing toolchain), 2 (missing required variables), 3 (demo contract mismatch).

- **Strengths:**
  - L36: Whitelist-based environment validation prevents accidental OTA to unintended targets.
  - L63–73: Version checking against `WORKSPACE_TOOLCHAIN.json` prevents toolchain drift.
  - L114–131: The demo contract validation is a critical safety feature that prevents incorrect demo account configuration from being published.
  - Exit codes are distinct (1, 2, 3) for different failure modes, enabling programmatic handling by calling scripts.

- **Issues, Bugs & Risks:**
  - L30: The toolchain path resolution assumes a specific directory structure (`../../../WORKSPACE_TOOLCHAIN.json`). If the script is moved or the monorepo structure changes, this will fail silently or with a confusing error.
  - L100: The regex `/^([A-Z0-9_]+)=(.*)$/` assumes EAS output format is exactly `KEY=VALUE`. If EAS changes its output format (e.g., adds whitespace, uses different delimiters), parsing will break.
  - L116: The demo API base URL is hardcoded to `http://127.0.0.1:18404/api/v1` which is a localhost address. This assumes the demo backend is always running locally, which may not be valid for all deployment scenarios.

- **Recommended Changes & Improvements:**
  - Consider making the expected demo contract values configurable via a JSON file rather than hardcoding them, to support different deployment scenarios.
  - Add a try-catch around the `JSON.parse` on L31 to provide a clearer error message if `WORKSPACE_TOOLCHAIN.json` is malformed.

---

## `scripts/ota/check-ota-safety.js` (Lines 1–148 of 148)

- **Purpose:** This safety guard script determines whether the current code changes can be safely delivered via an Over-The-Air (OTA) JavaScript update or if a new native binary build is required. It compares git commits and uncommitted files against the base binary commit (`--base` or `RTX5_OTA_BASE_REF`) and blocks publishing (exit code 2) if any native-impacting files changed (e.g., `ios/`, `android/`, `package.json`, Gradle files, icons, Expo config plugins).

- **Why We Use It:** OTA updates only deliver JavaScript/code changes; they cannot modify native code. If a developer accidentally includes native-impacting changes in an OTA release, those changes will be silently ignored on existing user devices, potentially causing crashes or feature mismatches. This script prevents such scenarios by checking the git diff against the last released native binary commit.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Shebang line for Node.js execution.
  - **L3–24:** JSDoc header explaining the script's purpose, CLI usage (`npm run ota:check-safe -- --base <commit>`), and key environment variables (`RTX5_OTA_BASE_REF`, `RTX5_ALLOW_MISSING_OTA_BASE`, `RTX5_FORCE_RUNTIME_VERSION`).
  - **L26:** Imports `execFileSync` from `node:child_process` for running git commands synchronously.
  - **L28–48:** Step 1: CLI flag parsing and environment overrides.
    - L29: Extracts `process.argv.slice(2)` as the arguments array.
    - L32–35: `getArgValue(name)` helper returns the value following a flag name, or empty string if not found.
    - L37–41: Resolves `baseRef` from `--base`, `-b`, or `RTX5_OTA_BASE_REF` environment variable.
    - L43–45: `allowMissingBase` can be set via `--allow-missing-base` flag or `RTX5_ALLOW_MISSING_OTA_BASE=true` env var.
    - L47–48: `allowForcedRuntime` is controlled by `RTX5_ALLOW_FORCE_RUNTIME_VERSION=true` env var.
  - **L50–55:** `git(gitArgs)` helper runs a git command synchronously and returns trimmed stdout. Uses `stdio: ['ignore', 'pipe', 'pipe']` to capture stdout and stderr while ignoring stdin.
  - **L57–61:** `normalizeChangedPath(file)` converts Windows backslashes to forward slashes and strips the `rtx5-app/` monorepo prefix from paths.
  - **L63–68:** Step 2: Checks if `RTX5_FORCE_RUNTIME_VERSION` is set without explicit approval. If so, exits with code 2 and a message explaining this requires an explicitly approved emergency rollback.
  - **L70–78:** Step 3: Validates the base binary commit exists. If `baseRef` is missing and `allowMissingBase` is true, warns and exits 0. Otherwise, exits with code 2. Validates the commit reference using `git rev-parse --verify`.
  - **L80–85:** Wraps the `git rev-parse` call in a try-catch to handle invalid commit references gracefully.
  - **L87–106:** Step 4: Collects all changed files from two sources:
    - L89–93: `git diff --name-only baseRef HEAD` for committed changes.
    - L95–106: `git status --porcelain` for uncommitted/untracked files. Handles renamed files by extracting the destination path (L102).
  - **L108–133:** Step 5: Defines `nativeImpactPatterns` — an array of regex patterns matching files that affect native binaries. Includes `ios/`, `android/`, `app.json`, `package.json`, lock files, Gradle files, Podfiles, icons, Expo config plugins, Metro/Babel configs, and `.easignore`.
  - **L135–137:** Filters changed files against the patterns and sorts the results.
  - **L139–144:** If any unsafe files are found, prints an error message listing each file and exits with code 2.
  - **L147:** Logs success message with the count of changed files and confirms 0 native-impacting files.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This is a local git analysis script.

- **Strengths:**
  - L109–133: The `nativeImpactPatterns` array is comprehensive, covering iOS, Android, dependency files, native assets, Expo plugins, and bundler configs.
  - L63–68: The `RTX5_FORCE_RUNTIME_VERSION` check prevents accidental fingerprint overrides that could break existing installations.
  - L100–105: Correctly handles renamed files in git status output by extracting the destination path.
  - Exit codes are meaningful: 2 for safety violations, 0 for success.

- **Issues, Bugs & Risks:**
  - L127: The pattern `/^with[A-Z].*\.js$/` matches any file starting with `with` followed by an uppercase letter and ending with `.js`. This could potentially match non-plugin files if they happen to start with `with` (e.g., `within-app.js`). The pattern assumes all such files are Expo config plugins.
  - L89–93: If `baseRef` is a tag or branch name that has moved, the diff may not represent the actual changes since the last release.
  - L34: `getArgValue` returns empty string if the flag is not found, which could mask errors if the caller forgets to pass `--base`.

- **Recommended Changes & Improvements:**
  - L127: Consider making the Expo plugin pattern more specific, e.g., `/^with[A-Z][a-zA-Z]+\.js$/` to reduce false positives.
  - Add a check to ensure `baseRef` is actually an ancestor of `HEAD` to prevent diffs against unrelated branches.


---
<!-- chunk:m02-c007 in=5115 out=6214 verified=true -->

## `scripts/ota/print-update-context.js` (Lines 1–101 of 101)

- **Purpose:** A Node.js diagnostic script that prints a structured "release context" summary immediately before an OTA (Over-The-Air) update is published. It outputs target channel, git commit SHA, dirty-state indicator, app version, and resolved runtime fingerprints for both Android and iOS platforms. This serves as an audit trail for release engineers to verify exactly which app binaries will receive the OTA bundle.

- **Why We Use It:** In an OTA update pipeline, knowing *which* binary version the update targets is critical for reproducibility and rollback decisions. This script provides a machine-printable, human-readable snapshot of all version-identifying metadata at publish time. It runs both manually (`npm run ota:context`) and automatically inside `scripts/eas-update.js`, ensuring every OTA publish has an associated audit log entry.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Shebang line declaring `/usr/bin/env node` — allows the script to be executed directly on Unix-like systems without explicitly invoking `node`.
  - **L2:** Empty line for visual separation.
  - **L3–21:** Multi-line JSDoc-style comment block documenting the script's purpose, usage instructions, and key CLI flags. The comment on L6–12 explains this is a pre-publish audit trail script. L14–16 documents two invocation methods: manual via npm script or automatic via `eas-update.js`. L18–20 documents that the channel can come from `--channel` flag, positional arg, or `EXPO_PUBLIC_APP_ENV` environment variable, and that `RTX5_FORCE_RUNTIME_VERSION` is shown if set.
  - **L23:** Imports `execFileSync` from Node's `child_process` module using the modern `node:` protocol prefix for clarity and to avoid potential module resolution ambiguity.
  - **L24:** Imports `fs` module without the `node:` prefix — a minor inconsistency but functionally equivalent.
  - **L26:** Comment introduces Step 1: parsing the channel name from multiple possible sources.
  - **L27:** Extracts CLI arguments from `process.argv`, skipping the first two elements (node binary path and script path).
  - **L29–33:** Defines `getArgValue(name)` helper that searches `args` array for a named flag (e.g., `--channel`) and returns the value immediately following it. Returns empty string if the flag is not found (`index >= 0` check).
  - **L35:** Resolves the `channel` variable with a priority chain: `--channel` CLI flag → first positional argument → `EXPO_PUBLIC_APP_ENV` environment variable → literal `'unknown'` fallback. This multi-source fallback ensures the script works in various invocation contexts.
  - **L37–42:** Defines `run(command, commandArgs)` helper that executes a synchronous child process with `utf8` encoding, pipes stdout (ignores stdin, pipes stderr), and trims whitespace from output. The `stdio: ['ignore', 'pipe', 'pipe']` configuration prevents stdin inheritance and captures both output streams.
  - **L44–51:** Defines `safeRun(command, commandArgs)` — a try/catch wrapper around `run()` that returns an empty string on any error. This is intentionally used for non-critical metadata lookups where failure should not abort the script. The bare `catch` without binding (L48) is modern JS syntax that discards the error object.
  - **L53:** Comment introduces Step 2: gathering git revision state and app metadata.
  - **L54:** Resolves the full path to `expo-updates/bin/cli.js` using `require.resolve()`. This is needed because the script must invoke the Expo Updates CLI programmatically.
  - **L56:** Runs `git rev-parse --short=12 HEAD` via `safeRun` to get a 12-character abbreviated commit SHA. Wrapped in `safeRun` so that a non-git environment (e.g., CI without git history) won't crash the script.
  - **L57:** Runs `git status --short` via `safeRun` to detect uncommitted changes. `Boolean()` coerces the output: non-empty string (dirty repo) → `true`, empty string (clean repo) → `false`.
  - **L58:** Reads and parses `app.json` synchronously, extracting the `.expo` sub-object. This accesses the Expo configuration block containing version, updates settings, and runtime version policy.
  - **L60–79:** Defines `resolveRuntime(platform)` function that invokes the Expo Updates CLI to resolve the runtime version fingerprint for a given platform (`android` or `ios`). Lines 64–69 call `run()` with `process.execPath` (the current Node binary), passing the resolved CLI path and arguments. Lines 70–72 catch errors and set output to empty string. Lines 73–78 attempt to JSON-parse the output and extract `.runtimeVersion`, falling back to raw output or `'unresolved'` if parsing fails.
  - **L81:** Comment introduces Step 3: assembling and printing the metadata object.
  - **L82–95:** Constructs the `context` object with all metadata fields: `channel`, `easEnvironment` (duplicated from channel for EAS compatibility), `gitSha`, `gitDirty`, `appVersion`, `updatesUrl` (with optional chaining `?.` and nullish coalescing `??`), `updatesEnabled`, `checkAutomatically`, `runtimePolicy` (nested property access), `forcedRuntimeVersion` from `RTX5_FORCE_RUNTIME_VERSION` env var, and platform-specific runtime versions for android/ios.
  - **L97:** Prints a header line `[OTA context]` for human readability.
  - **L98–100:** Iterates over all key-value pairs in `context` using `Object.entries()` and prints each as `key: value` via `console.log`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - No direct backend URLs. The script invokes `expo-updates/bin/cli.js` CLI tool locally to resolve runtime version fingerprints — this CLI may internally contact Expo/EAS servers, but that is abstracted away.
  - Environment variable `EXPO_PUBLIC_APP_ENV` is read (L35) as a fallback for channel name.
  - Environment variable `RTX5_FORCE_RUNTIME_VERSION` is read (L92) for display purposes.

- **Strengths:**
  - L35: Multi-source fallback chain for channel resolution provides flexibility across different invocation contexts (CLI, positional, env var).
  - L44–51: `safeRun` pattern gracefully handles failures in non-critical lookups (e.g., git not available in CI).
  - L88–91: Uses optional chaining (`?.`) and nullish coalescing (`??`) for safe property access on potentially missing `app.json` fields.
  - L60–79: `resolveRuntime` handles both JSON and non-JSON output from the Expo CLI, with a sensible fallback chain.
  - The script is self-documenting with comprehensive inline comments (L3–21).

- **Issues, Bugs & Risks:**
  - **L24:** Minor inconsistency: uses bare `require('node:fs')` would be more consistent with L23's `node:child_process` prefix. Functionally equivalent but stylistically inconsistent.
  - **L58:** `JSON.parse(fs.readFileSync('app.json', 'utf8'))` uses a relative path `'app.json'` which depends on the current working directory. If the script is invoked from a different directory, this will throw an unhandled `ENOENT` error. Should use `path.join(__dirname, '..', 'app.json')` for robustness.
  - **L32:** `getArgValue` returns `args[index + 1]` without checking if `index + 1` is within bounds. If `--channel` is the last argument (no value follows), this returns `undefined`, which is falsy but could cause confusing behavior in the priority chain on L35.
  - **L82–95:** The `easEnvironment` field (L84) is a duplicate of `channel` with no additional transformation — this may cause confusion about whether they serve different purposes.
  - **L92:** Reads `process.env.RTX5_FORCE_RUNTIME_VERSION` but the comment on L20 references `RTX5_FORCE_RUNTIME_VERSION` without the `RTX5_` prefix in the comment context — this is actually consistent, but the naming could be clearer about whether this is an override mechanism or just informational display.

- **Recommended Changes & Improvements:**
  - L24: Use `require('node:fs')` for consistency with `node:` prefix convention used in L23.
  - L58: Replace `'app.json'` with `path.join(__dirname, '..', '..', 'app.json')` to make the path resolution independent of the current working directory.
  - L32: Add bounds checking: `return index >= 0 && index + 1 < args.length ? args[index + 1] : '';`
  - Consider adding a `--json` output mode for machine-readable consumption by CI/CD pipelines.
  - Add error handling around the `JSON.parse` on L58 to gracefully handle malformed `app.json`.

---

## `scripts/patch-expo-ngrok-timeout.js` (Lines 1–72 of 72)

- **Purpose:** A postinstall patch script that increases the ngrok tunnel startup timeout from 10 seconds to 60 seconds inside Expo CLI's `AsyncNgrok.js` file. This prevents false tunnel failures on slow corporate or mobile networks during `npm start` development sessions.

- **Why We Use It:** Expo CLI's default 10-second ngrok tunnel timeout is too aggressive for developers on throttled or high-latency networks (common in enterprise environments and mobile tethering). Without this patch, developers experience spurious "tunnel failed" errors and are forced to retry. The patch is idempotent and gracefully handles cases where Expo has changed the internal file structure.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–14:** Multi-line comment block documenting the script's purpose, what it patches (the `TUNNEL_TIMEOUT` constant in `AsyncNgrok.js`), why (slow networks need >10s), and when it runs (postinstall or manually).
  - **L16:** Imports `fs` module without `node:` prefix — standard CommonJS style.
  - **L17:** Imports `path` module without `node:` prefix — standard CommonJS style.
  - **L19:** Comment introduces Step 1: locating the `AsyncNgrok.js` file in either nested or hoisted `node_modules` layouts.
  - **L20:** Computes `projectRoot` as the parent directory of the script's directory (`__dirname/..`), assuming the script lives in `scripts/`.
  - **L21–46:** Defines `candidates` array with two possible paths to `AsyncNgrok.js`:
    - L22–34: Nested path: `node_modules/expo/node_modules/@expo/cli/build/src/start/server/AsyncNgrok.js` — handles the case where `@expo/cli` is a dependency of `expo`.
    - L35–46: Hoisted path: `node_modules/@expo/cli/build/src/start/server/AsyncNgrok.js` — handles npm/yarn hoisting where `@expo/cli` is at the top level.
  - **L48:** Uses `Array.find()` to locate the first existing candidate path. `fs.existsSync()` is used for existence checking.
  - **L50–53:** If no candidate path exists, prints a warning and exits cleanly with code 0. This graceful degradation is important for CI environments where Expo CLI might not be installed.
  - **L55:** Comment introduces Step 2: checking whether the patch is already applied or if the source format has changed.
  - **L56:** Reads the entire `AsyncNgrok.js` file content as UTF-8 string.
  - **L57:** Defines the `before` string: the original 10-second timeout constant `const TUNNEL_TIMEOUT = 10 * 1000;`.
  - **L58:** Defines the `after` string: the patched 60-second timeout constant `const TUNNEL_TIMEOUT = 60 * 1000;`.
  - **L60–62:** Idempotency check: if the source already contains the `after` string (60-second version), the script exits immediately without re-patching. This prevents corruption from repeated applications.
  - **L64–67:** Shape-change detection: if neither the `before` nor `after` strings are found in the source, it means Expo has changed the internal structure. The script warns and exits gracefully rather than applying a blind replacement.
  - **L69:** Comment introduces Step 3: the actual replacement.
  - **L70:** Applies `String.replace()` to swap `before` for `after` and writes the modified content back to the same file. Note: `String.replace()` without a regex replaces only the first occurrence, which is correct here since there should be only one `TUNNEL_TIMEOUT` declaration.
  - **L71:** Prints a success message confirming the timeout was extended.
  - **L72:** Empty final line (file terminator).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - None in this slice. This script only modifies local `node_modules` files.

- **Strengths:**
  - L21–46: Handles both nested and hoisted `node_modules` layouts, making it resilient to different package manager configurations.
  - L50–53: Graceful exit with warning when `AsyncNgrok.js` is not found — does not crash CI pipelines.
  - L60–62: Idempotency check prevents double-patching.
  - L64–67: Shape-change detection prevents silent corruption if Expo changes internal APIs between versions.
  - The script is entirely defensive — every failure path exits cleanly with `process.exit(0)` rather than throwing.

- **Issues, Bugs & Risks:**
  - **L57–58:** The patch is brittle — it depends on the exact string `const TUNNEL_TIMEOUT = 10 * 1000;` existing in the Expo CLI source. Any whitespace change, variable rename, or refactor in an Expo update will break this patch silently (the warning on L65 is helpful but the developer may not notice).
  - **L70:** `source.replace(before, after)` — while `String.replace` without regex replaces only the first occurrence, if the file somehow contains the `before` string in a comment or string literal, it could be incorrectly replaced. A more precise approach would use a regex anchored to the full line.
  - **L56:** Reads the entire file into memory. For a small JS file this is fine, but there's no error handling if `fs.readFileSync` fails (e.g., permission denied, file locked on Windows).
  - **No version pinning:** The patch assumes the `before` string format will remain stable across Expo versions. A version-check or Expo version assertion would make this more robust.
  - **L20:** Uses `path.join(__dirname, '..')` to find project root — this assumes the script is always at `scripts/patch-expo-ngrok-timeout.js` relative to project root. If the script is moved, the path breaks.

- **Recommended Changes & Improvements:**
  - Add a try/catch around `fs.readFileSync` on L56 to handle file-read errors gracefully.
  - Consider using a regex like `/const TUNNEL_TIMEOUT = 10 \* 1000;/` for more robust matching.
  - Add an Expo CLI version check (read `@expo/cli` package.json) and only apply the patch for known-compatible versions.
  - Add a comment noting which Expo CLI versions this patch was tested against.
  - Consider using `patch-package` or `patch-package` alternatives for more sustainable dependency patching rather than raw string replacement.

---

## `scripts/patch-expo-start.js` (Lines 1–102 of 102)

- **Purpose:** A dual-purpose postinstall script that (1) patches `expo/bin/cli` to route plain `npx expo start` through a custom `plainExpoStart.js` launcher for developers, and (2) on Linux EAS/CI build machines, writes memory-safe Gradle properties to prevent OOM crashes during Android builds.

- **Why We Use It:** This script solves two distinct problems:
  1. **Developer experience:** Ensures `npx expo start` automatically uses the project's USB launcher (`plainExpoStart.js`) which provides the correct Expo Go SDK runtime and reliable terminal QR code — without requiring developers to remember special commands.
  2. **CI/CD stability:** Prevents cloud Android build failures caused by Gradle's default memory settings on resource-constrained EAS build workers. The sequential workers, tuned JVM heap, and disabled R8 minification are all memory-safety measures.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–24:** Multi-line comment block documenting the script's dual purpose, when it runs (postinstall or manual), unit test coverage (`tests/startup/plainExpoStart.test.ts`), and key environment variables (`EAS_BUILD`, `CI`, `GRADLE_USER_HOME`).
  - **L26:** Imports `fs` with `node:` prefix — modern Node.js convention.
  - **L27:** Imports `path` with `node:` prefix — modern Node.js convention.
  - **L29–30:** Defines a sentinel `marker` string `'// RTX5 plain Expo start compatibility'` used as an idempotency guard. This comment is injected into the patched file so subsequent runs can detect the patch is already applied.
  - **L32–43:** Defines `patchExpoCli(source)` function — the core patching logic for the Expo CLI:
    - **L34:** Early return if `marker` already exists in source (idempotency check).
    - **L35–36:** Searches for `require('@expo/cli');` in the source. If not found, throws a descriptive error — this is the expected entry point in `expo/bin/cli`.
    - **L37–42:** Replaces the simple `require('@expo/cli');` with a multi-line block that: (a) resolves the project root directory, (b) constructs the path to `plainExpoStart.js`, (c) checks if the file exists and if `routePlainExpoStart()` returns truthy, (d) falls back to `require('@expo/cli')` if the custom launcher is unavailable or doesn't handle the command. This fallback pattern ensures the patch degrades gracefully.
  - **L45–46:** Comment and check: `require.main === module` ensures file mutations only happen when executed directly, not when imported by unit tests. This is a standard Node.js pattern for testability.
  - **L48:** Computes `projectRoot` as parent of `__dirname`.
  - **L49:** Resolves `expo/package.json` using `require.resolve` with `paths` option to find the `bin/cli` file. This handles cases where `expo` is not at the top-level `node_modules`.
  - **L50:** Reads the CLI file content as UTF-8.
  - **L51:** Calls `patchExpoCli()` to transform the source.
  - **L52–55:** If the patched source differs from the original, writes it back and prints a success message. The `!==` check prevents unnecessary file writes when the patch is already applied.
  - **L57–58:** Comment and condition: Gradle memory configuration only applies on Linux platforms with `EAS_BUILD` or `CI` environment variables set. This prevents interference with local macOS/Windows development.
  - **L59:** Outer try/catch wraps the entire Gradle configuration block — failures here won't crash the postinstall.
  - **L60:** Imports `os` module for accessing `os.homedir()`.
  - **L61–70:** Defines `gradleOverrides` array with memory-safe Gradle settings:
    - `org.gradle.parallel=false` — disables parallel builds to reduce memory pressure.
    - `org.gradle.workers.max=2` — limits Gradle workers to 2.
    - `org.gradle.jvmargs=-Xmx2560m -XX:MaxMetaspaceSize=512m -XX:+UseG1GC -XX:+UseStringDeduplication -Dfile.encoding=UTF-8` — caps JVM heap at 2560MB, uses G1GC, enables string deduplication for memory-constrained environments.
    - `kotlin.daemon.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=384m` — limits Kotlin daemon memory.
    - `reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64` — specifies all ABIs (needed for Play Store AAB).
    - `expo.useLegacyPackaging=false` — disables legacy packaging for 16KB page alignment compliance.
    - `android.enableMinifyInReleaseBuilds=false` — disables R8 minification to save memory.
    - `android.enableShrinkResourcesInReleaseBuilds=false` — disables resource shrinking to save memory.
  - **L72–76:** Writes user-level `~/.gradle/gradle.properties` — this applies even before `expo prebuild` creates the `android/` directory. Uses `GRADLE_USER_HOME` env var or defaults to `os.homedir()/.gradle`. Creates the directory recursively if needed.
  - **L78–94:** Conditionally updates `android/gradle.properties` if it exists:
    - L80: Checks file existence.
    - L81–88: Uses chained `.replace()` with multiline regex to update existing Gradle properties. Each regex targets a specific property key (`org.gradle.jvmargs`, `org.gradle.parallel`, `reactNativeArchitectures`, `expo.useLegacyPackaging`, `android.enableMinifyInReleaseBuilds`, `android.enableShrinkResourcesInReleaseBuilds`).
    - L89: Appends the full `gradleOverrides` array as additional properties (this may create duplicate keys if the regex replacements didn't match).
    - L90: Writes the updated content back.
    - L91: Prints success message for the android/gradle.properties path.
    - L93: Alternative message when `android/gradle.properties` doesn't exist.
  - **L95–97:** Catch block warns about Gradle configuration failures without crashing.
  - **L99:** Closes the `require.main === module` block.
  - **L101:** Exports `patchExpoCli` function for unit testing via `tests/startup/plainExpoStart.test.ts`.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - No direct backend URLs. This script modifies local filesystem files (`node_modules/expo/bin/cli` and `gradle.properties` files).
  - References `scripts/android/plainExpoStart.js` (L39) which is a sibling script — its contract is that it exports a `routePlainExpoStart(projectRoot)` function returning a truthy value if it handled the command.
  - Environment variables read: `EAS_BUILD` (L58), `CI` (L58), `GRADLE_USER_HOME` (L73).

- **Strengths:**
  - L30, L34: Sentinel marker pattern provides clean idempotency detection.
  - L36: Throws a descriptive error when the Expo CLI entry point format changes — helps developers diagnose Expo version incompatibilities.
  - L40: Graceful fallback to `require('@expo/cli')` if `plainExpoStart.js` is missing — the patch doesn't break the CLI.
  - L46: `require.main === module` guard enables unit testing without side effects.
  - L58: Platform and environment guards (`linux` + `EAS_BUILD`/`CI`) prevent Gradle overrides from affecting local development.
  - L59, L95–97: Try/catch around Gradle configuration prevents postinstall failures from blocking `npm install`.
  - L101: Module export enables testability.
  - L82–88: Regex-based replacement handles existing Gradle properties correctly.

- **Issues, Bugs & Risks:**
  - **L89:** After the regex replacements (L82–88), the script appends `gradleOverrides.join('\n')` again (L89). This creates duplicate property entries in `android/gradle.properties`. While Gradle uses last-value-wins semantics, this is messy and could confuse developers reading the file.
  - **L66:** `reactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64` includes `x86` and `x86_64` which are emulator-only ABIs. For Play Store AAB builds, these increase APK size unnecessarily. The comment on L91 mentions "4 ABIs" but the project may only need `arm64-v8a` for physical devices and `x86_64` for emulator testing.
  - **L49:** `require.resolve('expo/package.json', { paths: [projectRoot] })` may fail if `expo` package is not installed yet (e.g., during initial `npm install` before dependencies are resolved). No try/catch wraps this call.
  - **L70:** The `.replace()` calls on L82–88 use `gm` flags but the `^` anchor with `m` flag means each property must be on its own line. If a property spans multiple lines (unlikely in `.properties` format but possible with backslash continuation), the regex won't match.
  - **L68–69:** Disabling R8 minification and resource shrinking (`enableMinifyInReleaseBuilds=false`, `enableShrinkResourcesInReleaseBuilds=false`) may produce larger APK/AAB artifacts and is a trade-off against build stability. This should be documented as intentional.
  - **L37–42:** The injected code uses `require('node:path')` and `require('node:fs')` inside the patched `expo/bin/cli` file — these inline `require` calls add overhead on every Expo CLI invocation. Caching these at module scope would be more efficient.
  - **L76:** `fs.writeFileSync(userPropsPath, gradleOverrides.join('\n') + '\n', 'utf8')` — this overwrites the entire user-level `gradle.properties` file, potentially destroying user-defined Gradle settings. Should merge with existing content instead.

- **Recommended Changes & Improvements:**
  - L89: Remove the duplicate append of `gradleOverrides` after regex replacements, or implement proper merge logic that doesn't create duplicates.
  - L76: Read existing `~/.gradle/gradle.properties` first and merge overrides rather than overwriting the entire file.
  - L49: Wrap in try/catch to handle the case where `expo` package is not yet installed.
  - Consider making `reactNativeArchitectures` configurable via environment variable rather than hardcoding all 4 ABIs.
  - L68–69: Add a comment explaining why R8/resource shrinking is disabled (memory constraints on EAS workers) and whether this affects production artifact size.
  - Add version compatibility checks for the Expo CLI entry point format to provide better error messages when Expo updates change the internal structure.


---
<!-- chunk:m02-c008 in=8896 out=2115 verified=true -->

## `scripts/patch-react-native-dev-middleware.js` (Lines 1–487 of 2037)

- **Purpose:** This file is a comprehensive post-install script that applies 11 idempotent patches to `node_modules/` after `npm install` runs. It fixes compatibility issues between the RTX5 mobile trading app's Expo/React Native environment and various third-party libraries. The patches cover React Native DevTools browser launching, `@react-navigation/*` bridging to expo-router's vendored React Navigation (for SDK 58+), StyleSheet restoration, WebView type fixes, component ref instance types, `@expo/ws-tunnel` reliability hardening, Metro single-bundle mode, and native module resolution for `expo-asset` and `expo/winter`.

- **Why We Use It:** In the RTX5 ecosystem, Expo SDK 58+ introduced breaking changes in React Navigation internals and Metro bundler behavior that cause runtime crashes in production mobile builds. Rather than forking these dependencies or waiting for upstream fixes, this script applies targeted compatibility patches after installation. It runs automatically via `package.json`'s `postinstall` hook and is re-invoked before Metro starts via `scripts/android/start-dev-client-usb.js`. The idempotent design (checking markers before writing) allows safe repeated execution.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–36:** File header comment block documenting the script's purpose, listing all 11 patches it applies, explaining when/how it runs (postinstall, before Metro start, manual invocation), and noting the idempotent safety design where every patch checks a marker or exact original snippet before writing.
  - **L37–40:** Requires core Node.js modules `fs` for filesystem operations and `path` for path manipulation.
  - **L41–42:** Defines `projectRoot` as parent of `__dirname` and `nodeModulesDir` as the `node_modules` directory within the project root.
  - **L44–56:** **PATCH 1** - Targets React Native DevTools browser launcher (`DefaultBrowserLauncher.js`). Comment explains the fix: resolves on process "spawn" event instead of waiting for browser stdout data, preventing hangs on Windows.
  - **L58–72:** Checks if launcher file exists, reads source, and applies string replacement. Replaces `childProcess.on("error", reject)` pattern with `childProcess.on("spawn", ...)` that calls `childProcess.unref()` and resolves, preventing the process from hanging when DevTools opens.
  - **L74–93:** **PATCH 2** - Bridges `@react-navigation/*` packages to expo-router's vendored copy for SDK 58+ compatibility. Lists all navigation package variants that need bridging: native, bottom-tabs, elements, routers, core, stack, drawer, native-stack, material-top-tabs.
  - **L94–96:** Creates the scope directory `@react-navigation` in node_modules with `{ recursive: true }` to handle missing directories.
  - **L97–124:** For each navigation package, creates shim directories with `package.json`, `index.js`, and `index.d.ts` files that re-export from expo-router's vendored React Navigation copy. The shim `package.json` uses version `8.0.0-expo-router` to distinguish it from upstream versions.
  - **L125:** Logs successful bridging of all `@react-navigation/*` packages to expo-router's vendored navigation.
  - **L127–137:** Defines helper function `patchFileOnce` that reads a file, checks if a marker string already exists (idempotency check), applies a replacer function, and only writes if content actually changed.
  - **L139–159:** **PATCH 2b** - Restores missing React Navigation v7/v8 TypeScript fields. Patches `core/types.d.ts` to add `UNSTABLE_routeNamesChangeBehavior`, `beforeRemove` event type, and simplifies `DescriptorRoute` type alias.
  - **L161–168:** Patches `createNavigatorFactory.d.ts` to allow optional static config argument on the factory return type by changing `() => any` to `(config?: any) => any`.
  - **L170–177:** Patches `withLayoutContext.d.ts` to allow optional `isCustomNavigator` third parameter in the function signature.
  - **L179–209:** Re-exports `BottomTabNavigatorProps` and adds `navigation` property to `BottomTabBarProps` for custom tab bar implementations. The replacement includes full type definitions for both `BottomTabBarProps` and `BottomTabNavigatorProps`.
  - **L211–225:** Patches `BottomTabBar.js` runtime to fall back to `navigation` when older callers don't provide v8 `emitter`/`navigateToTab` props. Sets `emitter = emitter ?? navigation` and provides fallback navigation logic.
  - **L227–252:** Patches `useDescriptors.js` to emit the v7-style `beforeRemove` event before actual removal, enabling screen exit guards. The replacement emits both `beforeRemove` (with `canPreventDefault: true`) and the original event type.
  - **L254–261:** Restores `preloadedRouteKeys` type declaration in `TabRouter.d.ts` for router consumers that depend on this field.
  - **L263–274:** Patches router types in `routers/types.d.ts` to add `routeParamList`, `getInitialState`, and `getRehydratedState` methods.
  - **L276–286:** Patches `extendRouter.d.ts` to add `getInitialState` and `getRehydratedState` methods to the `ExtendedRouter` type with hybrid action-result object signatures.
  - **L288–378:** Implements v7/v8 runtime compatibility in `extendRouter.js`. Populates `preloadedRouteKeys` from routes marked with `isPreloaded`, implements `getInitialState`/`getRehydratedState`, and returns hybrid action-result objects that combine navigation state with metadata like `affectedRouteKey` and `browserHistory`.
  - **L380–418:** Updates `useNavigationBuilder.js` to accept raw state returns from custom routers and keep tab routes synced. Handles the case where router returns raw state object without `state` property by wrapping it properly, and fixes `navigation` helpers to use `state` instead of `committedState`.
  - **L420–472:** Updates `TabRouter.js` to ensure all declared tab routes always stay present in `state.routes`. Implements `ensureAllDeclaredRoutes` helper that merges existing routes with declared route names, preserving existing route keys while adding missing ones with `nextKey(name)`.
  - **L473–487:** Handles `ROUTE_NAMES_CHANGED` action case, checking if route names changed and filtering/adding routes accordingly. The code shown is incomplete (cuts off at line 487).

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice. This file deals entirely with filesystem operations on `node_modules/` and does not make any network requests or reference backend endpoints.

- **Strengths:**
  - L32–35: Explicit idempotency guarantee - every patch checks markers before writing, making the script safe to run multiple times.
  - L127–137: Well-designed `patchFileOnce` helper function that encapsulates the read-check-replace-write pattern, reducing code duplication.
  - L74–125: Comprehensive bridging strategy for `@react-navigation/*` covering 9 different navigation package variants.
  - L139–209: Thorough TypeScript type restoration ensuring v7/v8 compatibility for navigation APIs.
  - L288–378: Sophisticated hybrid result objects using `Object.defineProperties` to add metadata without polluting enumerable properties.

- **Issues, Bugs & Risks:**
  - L37–40: Uses CommonJS `require()` instead of ES6 `import` syntax, which may be inconsistent with modern Node.js/Expo patterns (though necessary for postinstall scripts).
  - L58–72: The string replacement for browser launcher is fragile - depends on exact whitespace and formatting of the original file, which could break if React Native updates the file.
  - L98–124: The shim files use relative paths (`../../expo-router/build/react-navigation/`) which assumes a specific directory structure that could change.
  - L291–378: The complex string replacements for `extendRouter.js` are extremely fragile and depend on exact code formatting, making this highly susceptible to breaking on dependency updates.
  - L420–487: The code appears incomplete at line 487 (cuts off mid-replacement), suggesting this is a partial file slice that may have runtime implications if the full file is needed.

- **Recommended Changes & Improvements:**
  - Add version detection logic to only apply patches when specific Expo/React Navigation versions are detected, rather than unconditionally patching.
  - Replace fragile string replacements with AST-based transformations using a tool like `jscodeshift` for more robust patching.
  - Add validation checks after each patch to verify the replacement actually occurred and the resulting file is syntactically valid.
  - Consider using `patch-package` or similar dedicated patching tools instead of custom string replacements for better maintainability.
  - Add unit tests that verify each patch applies correctly and produces expected output.


---
<!-- chunk:m02-c009 in=4655 out=3392 verified=true -->

## `scripts/patch-react-native-dev-middleware.js` (Lines 488–761 of 2037)

- **Purpose:** This script segment applies five post-install monkey-patches (numbered 1b/2 through 6a) to the `node_modules` of a React Native / Expo mobile project. It patches: (1b/2) expo-router state reducer source files to normalize v7/v8 state shapes for route handling, (3) `StyleSheet.absoluteFillObject` re-export for RN 0.88+ backward compatibility across `.js` and `.d.ts` type files, (4) `react-native-webview` default generic type fix (`P = undefined` → `P = {}`), (5) React Native instance type aliases for `View`, `ScrollView`, and `TextInput` in `types_generated`, and (6a partial) `@expo/ws-tunnel` WebSocket constructor resolution for both `ws@7` and `ws@8` named exports.

- **Why We Use It:** These patches exist because the project uses specific versions of React Native (0.88+), expo-router, and Expo tooling that introduced breaking API changes. Rather than waiting for upstream fixes or upgrading entire dependency trees, the team applies targeted, idempotent post-install patches to keep the dev/build toolchain functional. The expo-router patches fix navigation state normalization between v7 (raw) and v8 (wrapped `{ state, affectedRouteKey }`) state shapes. The StyleSheet and type patches maintain backward compatibility for existing UI library code. The ws-tunnel patches ensure `npm start --tunnel` works reliably with mixed `ws` major versions and flaky networks.

- **Line-by-Line & Comment Walkthrough:**

  - **L488–494:** This is the tail end of a previous patch replacement (PATCH 2, expo-router state reducers). Lines 488–494 show the replacement code for a case handler that resets route state when routes are empty after filtering. It sets `index: -1` and `history: []`, with `affectedRouteKey: undefined`. This is the "no valid routes" fallback case.

  - **L496–497:** Computes `focusedKey` from the current state's focused route index, then finds the `focusedIndex` in the new routes array by matching route keys. This handles route re-indexing after state normalization.

  - **L498–522:** The `ROUTE_NAMES_CHANGED` case handler replacement. It checks if route names are equal via `isArrayEqual` and if routes count matches — if so, just normalizes history. Otherwise, it filters routes to only include declared route names, adds a fallback route if empty, ensures all declared routes exist, and handles the empty-routes edge case (lines 508–518). Lines 520–522 compute the focused route key and index, with a fallback match by route name if the key doesn't match directly.

  - **L523–527:** Another `.replace()` call patching `addRouteIfMissing` to wrap its first argument with `ensureAllDeclaredRoutes(state.routes, state.routeNames)`, ensuring all declared routes are present before adding a new route.

  - **L528:** Closing parenthesis for the chained replace calls of PATCH 2.

  - **L530:** Comment: "Teach expo-router's global state reducers to unwrap both v8 `{ state, affectedRouteKey }` and raw v7 state returns." This explains the dual-version compatibility goal.

  - **L531–532:** Constructs file paths to `expo-router/build/global-state/resolveNavigationDestination.js` within `nodeModulesDir`.

  - **L534–561:** A `patchFileOnce` call targeting `resolveNavigationDestination.js`. The source replacement (lines 536–543) is shown but the actual replacement code (lines 545–559) introduces a `getSelection(result)` helper function that handles both v8 format (`result.state`) and v7 format (`result` as raw array with `.routes` property). It extracts `affectedRouteKey` and finds the corresponding route, returning `{ state, route }`. This dual-format unwrapping is the core of the v7/v8 bridge.

  - **L563–584:** Another `patchFileOnce` call targeting `reduceNavigationTree.js`. The source replacement (lines 566–573) shows the original code structure. The replacement (lines 575–582) introduces `resolvedAffectedKey` with fallback logic: first tries `result.affectedRouteKey`, then falls back to `result.routes[result.index].key` for array-shaped results. This handles the navigation tree reduction for both state formats.

  - **L585:** Closing brace of the `reduceNavigationTree` patch block.

  - **L587–591:** Comment block for PATCH 3: "Restore `StyleSheet.absoluteFillObject` (RN 0.88+)." Explains that React Native 0.88 removed `absoluteFillObject` in favor of `absoluteFill`, and the patch re-exports it for backward compatibility with existing UI libraries.

  - **L592–611:** Patch 3, Part 1: Patches `react-native/Libraries/StyleSheet/StyleSheetExports.js`. If the file exists and doesn't already contain `absoluteFillObject`, it inserts `absoluteFillObject: absoluteFill,` after the existing `absoluteFill,` line. This is the runtime JS patch that re-exports the deprecated alias.

  - **L613–632:** Patch 3, Part 2: Patches `react-native/types_generated/Libraries/StyleSheet/StyleSheetExports.d.ts`. Adds `export declare const absoluteFillObject: AbsoluteFillStyle;` and its type alias alongside the existing `absoluteFill` declarations. This ensures TypeScript compilation recognizes the re-exported symbol.

  - **L634–653:** Patch 3, Part 3: Patches `react-native/types_DEPRECATED/Libraries/StyleSheet/StyleSheet.d.ts`. Adds `export const absoluteFillObject: AbsoluteFillStyle;` to the deprecated types path, ensuring type-checking works across both `types_generated` and `types_DEPRECATED` type definition locations.

  - **L655–659:** Comment block for PATCH 4: "Fix `react-native-webview` default generic type (`P = {}`)." Explains that `P = undefined` causes TypeScript intersection `WebViewProps & undefined` to collapse to `never`, breaking type-checking on `<WebView>` components.

  - **L660–673:** Patch 4: Patches `react-native-webview/index.d.ts`. If the file contains `declare class WebView<P = undefined>`, replaces it with `declare class WebView<P = {}>`. This is a straightforward type-level fix — changing the default generic parameter from `undefined` to `{}` prevents TypeScript from collapsing intersection types to `never`.

  - **L675–679:** Comment block for PATCH 5: "Restore instance types for core RN components (RN 0.88)." Explains that circular `typeof $$View` aliases are replaced with concrete `*Instance` types so React refs to View, ScrollView, and TextInput type-check properly.

  - **L680–688:** Defines a reusable `patchInstanceType` helper function. Takes a relative path, a `fromDecl` string to search for, and a `toDecl` replacement. If the file exists and contains the target declaration, it replaces it. This DRY abstraction is used three times below.

  - **L690–694:** Applies `patchInstanceType` to `Libraries/Components/View/View.d.ts`: replaces `declare type $$View = typeof $$View;` with `declare type $$View = ViewInstance;`. Fixes the circular self-reference that breaks ref typing.

  - **L695–699:** Applies `patchInstanceType` to `Libraries/Components/ScrollView/ScrollView.d.ts`: replaces `declare type $$ScrollView = typeof $$ScrollView;` with `declare type $$ScrollView = ScrollViewInstance;`.

  - **L700–704:** Applies `patchInstanceType` to `Libraries/Components/TextInput/TextInput.d.ts`: replaces `declare type $$TextInput = typeof $$TextInput;` with `declare type $$TextInput = TextInputInstance;`.

  - **L706–710:** Comment block for PATCH 6: "Hardening `@expo/ws-tunnel`, `ws`, and `@expo/cli` tunnel resilience." Applies five fixes so `npm start --tunnel` stays stable on flaky networks and proxies broker TCP bridge paths (`/api/`, `/ws`, `/health`, etc.) to `127.0.0.1:18404`.

  - **L711–724:** Patch 6, Part 1 (sub-patch 6a-pre): Ensures the root `ws/index.js` exports `WebSocket.WebSocket = WebSocket` and `WebSocket.WebSocketServer = WebSocket.Server`. This makes the `ws` package's named exports compatible with `ws@8` consumption patterns when the root package is `ws@7.x`. The check `!wsSource.includes('WebSocket.WebSocket = WebSocket;')` makes this idempotent.

  - **L726–748:** Patch 6, Part 2 (sub-patch 6a-bridge): Bridges `@expo/cli`'s bundled `ws@8` into `@expo/ws-tunnel/node_modules/ws`. Creates the directory, writes a `package.json` with `name: 'ws'`, `version: '8.22.1'`, `main: 'index.js'`, and writes an `index.js` that re-exports `require('../../../cli/node_modules/ws')`. This ensures the `@expo/ws-tunnel` package resolves to the correct `ws@8` version regardless of what's in the root `node_modules/ws`.

  - **L750–754:** Comment and setup for sub-patch 6a: reads `@expo/ws-tunnel/build/index.js` into `tunnelSource` and initializes `changed = false` to track whether any modifications were applied.

  - **L756–761:** Sub-patch 6a: If the tunnel source contains `new s.WebSocket(`, replaces it with `new (s.WebSocket || s)(` — this supports both `ws@8` named export (`s.WebSocket`) and `ws@7` default export (`s` directly as constructor). Sets `changed = true` to indicate a modification was made.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - The comment on L709 references broker TCP bridge paths: `/api/`, `/ws`, `/health` — these are proxied to `127.0.0.1:18404` via the expo ws-tunnel.
  - `ws@8.22.1` version is hardcoded in the synthesized `package.json` (L737).
  - No direct REST endpoint calls or HTTP methods in this slice; this is a build-time patching script.

- **Strengths:**
  - **Idempotent patches:** Every patch checks for existing content before applying (L602, L623, L644, L664, L685, L715), ensuring re-running the script doesn't duplicate patches.
  - **Defensive file existence checks:** `fs.existsSync()` guards at L600, L621, L642, L662, L683, L713, L729, L752 prevent crashes when optional dependencies aren't installed.
  - **Reusable abstraction:** The `patchInstanceType` helper (L681–688) eliminates code duplication across three component type patches.
  - **Comprehensive type coverage:** Patches both `types_generated` and `types_DEPRECATED` paths (L613, L634), covering TypeScript's type resolution across different type definition locations.
  - **Dual-version compatibility:** The `getSelection` helper (L545–559) gracefully handles both v7 and v8 state shapes, making the patch resilient to mixed dependency versions.

- **Issues, Bugs & Risks:**
  - **L507:** The `addFallbackRouteIfEmpty` and `ensureAllDeclaredRoutes` functions are referenced but their definitions are in the replacement strings (not in the original source), making them fragile if expo-router changes its internal API between minor versions.
  - **L534–561:** The `patchFileOnce` call's source match string (the `if (result === undefined...` block) is extremely brittle — any whitespace change, variable rename, or formatting difference in the upstream `expo-router` build output will cause the patch to silently fail.
  - **L564–583:** The source replacement for `reduceNavigationTree.js` references variables like `result?.browserHistory` and `browserHistory: result?.browserHistory` (L570, L577), but the replacement uses `result?.affectedRouteKey` and `resolvedAffectedKey` (L575, L581) — there's a potential mismatch where `browserHistory` is set but `affectedRouteKey` might not exist in the result shape for v7 paths.
  - **L604–606:** The `absoluteFill` string replacement is order-dependent — if `absoluteFill,` appears multiple times in the file or the whitespace differs (e.g., trailing spaces), the patch will either fail or apply incorrectly.
  - **L737:** The hardcoded version `'8.22.1'` for the bridge `ws` package could become stale if `@expo/cli` updates its bundled `ws` version, creating a version mismatch between the bridge metadata and the actual module.
  - **L746:** The relative path `'../../../cli/node_modules/ws'` assumes a specific `node_modules` nesting depth that may not hold with npm/yarn pnpm hoisting or monorepo configurations.
  - **L758:** The `new (s.WebSocket || s)(` replacement assumes `s` is always an object; if `ws@7` exports the constructor directly at the top level (not as a property), the `s` fallback would be the module itself, which may or may not be callable.

- **Recommended Changes & Improvements:**
  - Add version-range assertions before applying patches (e.g., check `react-native` version in `package.json` before applying RN 0.88 patches) to prevent misapplied patches on incompatible versions.
  - Use `patchFileOnce` with more specific/unique match strings or add logging when a patch fails to match, so developers can diagnose silent failures.
  - For the `@expo/ws-tunnel` bridge (L746), use `require.resolve` or a dynamic path computation rather than a hardcoded relative path to handle varied `node_modules` layouts.
  - Add a post-patch verification step that re-reads each patched file and confirms the expected content is present, failing the build if a patch didn't apply.
  - Consider using `sed`-style regex matching instead of exact string matching for the expo-router patches (L534–583), since build output formatting can vary between expo-router minor versions.


---
<!-- chunk:m02-c010 in=9798 out=3832 verified=true -->

## `scripts/patch-react-native-dev-middleware.js` (Lines 762–966 of 2037)

- **Purpose:** This file segment is part of a postinstall/build-time patching script that applies targeted monkey-patches to Expo/React Native Metro bundler internals (ws-tunnel, Metro multipart response, AsyncWsTunnel) to harden the development experience for the RTX5 mobile trading terminal. It patches DNS resolution fallbacks, WebSocket reconnection logic, bundle keep-alive mechanisms, TCP bridge proxy routing, and multipart response heartbeats to prevent tunnel disconnections and timeouts during slow bundle compilations.

- **Why We Use It:** The Expo WebSocket tunnel is fragile under slow bundle compilation, ISP DNS failures, and iOS NSURLSession 60-second read timeouts. Standard Expo/Metro code lacks: (1) Cloudflare/Google DNS fallback for ISP DNS failures on Expo tunnel subdomains, (2) bounded reconnection with initial retries, (3) periodic keep-alive pulses during `.bundle` compilation, (4) TCP bridge routing to local host bridge, and (5) multipart progress heartbeats. Without these patches, developers experience dropped connections, stalled bundle transfers, and connection timeouts—especially on iOS where NSURLSession is aggressive about idle timeouts.

- **Line-by-Line & Comment Walkthrough:**

  - **L762:** Comment introduces section 6b: adds Cloudflare/Google public DNS lookup fallback when local ISP DNS fails to resolve Expo tunnel subdomains. This is critical because some ISPs have broken DNS or cache stale records for Expo's dynamic tunnel subdomains.

  - **L763:** Original WebSocket module code from Expo's ws-tunnel (`363:(e,t,r)=>...`). Creates WebSocket with `skipUTF8Validation`, `maxPayload:1MB`, conditional `perMessageDeflate`, and `arraybuffer` binary type. No custom DNS lookup—relies on system DNS.

  - **L764:** Patched WebSocket module adds `rtx5TunnelLookup` function: (1) imports `node:dns`, (2) tries system DNS first via `dns.lookup`, (3) on failure or empty result, falls back to Cloudflare (`1.1.1.1`, `8.8.8.8`, `1.0.0.1`, `8.8.4.4`), (4) special handling for `.on.expo.app` domains tries parent domain resolution with hardcoded fallback IPs `104.18.20.213`/`104.18.21.213`, (5) special handling for `.boltexpo.dev` domains with fallback IPs `172.67.219.71`/`104.21.65.231`, (6) WebSocket creation adds `handshakeTimeout:3e4` (30s) and applies custom `lookup` option for non-local hosts. The `t.on("error",(()=>{}))` suppresses unhandled error events.

  - **L765–768:** Conditional replacement: only applies patch if `rtx5TunnelLookup` marker is absent AND source contains the original module. Sets `changed=true` to track that a patch was applied.

  - **L770:** Comment introduces section 6c: adds initial connection retries (3x), faster bounded reconnect backoff (max 5s, 20 tries), tolerant heartbeat during large bundle uploads, and safe socket shutdown. This addresses flaky network conditions during development.

  - **L771:** Original `createTunnel` function: simple reconnection with exponential backoff (`f*2**r`), max 10 reconnects, heartbeat tracking via `s` counter, ping/pong handlers, and interval-based heartbeat check every `y` ms.

  - **L772:** Previous patched `createTunnel` function: adds `isReconnectAttempt` parameter, increases `maxReconnect` to 20, caps backoff delay at 5s (`Math.min(f*2**r,5e3)`), introduces `scheduleReconnect()` helper, initial retry loop with `maxInitialAttempts=3` (or 1 for reconnect attempts), and safe socket shutdown with `terminate()` for connecting sockets vs `close()` for established ones.

  - **L773:** Final patched `createTunnel` function: extends previous patch with `missedHeartbeats` counter (resets on heartbeat/message), tolerates up to 2 missed heartbeats before terminating, checks `e.bufferedAmount>0` to detect active data transfer, and increments `missedHeartbeats` progressively instead of immediate termination. This prevents premature socket termination during large bundle uploads when heartbeat responses are delayed.

  - **L774–782:** Conditional replacement: tries replacing `prevPatchedCreateTunnelFn` first, then `origCreateTunnelFn`, with `patchedCreateTunnelFn`. Only applies if `missedHeartbeats` marker is absent, ensuring idempotent patching.

  - **L784:** Comment introduces section 6d: adds periodic keep-alives during slow `.bundle` compilations for both JS (Android) and `multipart/mixed` (iOS) to prevent tunnel edge proxies and iOS NSURLSession from dropping idle responses. Critical because bundle compilation can exceed 60s, causing iOS to abort the request.

  - **L785:** Original proxied fetch code: retries on `ECONNREFUSED` with linear backoff, uses `encodeResponse` for response streaming, and sends `ResponseAbort` on failure.

  - **L786:** Previous patched proxied fetch: adds `redirect:"manual"` to prevent redirect following (needed for multipart handling).

  - **L787:** Creates `prevPatchedProxiedFetch3e5` variant with 300s connect timeout instead of 30s, accommodating slow bundle compilation.

  - **L788:** JS-only keep-alive patch: detects `.bundle` requests (non-multipart), sets 12s early header timer, sends early 200 response with space chunks every 5s to keep connection alive during slow compilation. Uses `sendChain` to serialize sends, and clears keep-alive on abort.

  - **L789:** Final multipart-aware keep-alive patch: (1) detects both regular and multipart bundle requests, (2) uses boundary `3beqjf3apnqeu3h5jqorms4i`, (3) 8s early header timer (faster than L788's 12s), (4) sends JSON progress `{"done":0,"total":1,"percent":0}` every 4s, (5) for multipart, strips preamble before boundary, (6) handles both early-sent and normal response paths, (7) uses `filterResponseHeaders` for multipart part headers, (8) 300s connect timeout, (9) manual redirect handling. This prevents iOS NSURLSession timeout during slow bundle compilation.

  - **L790–798:** Conditional replacement: tries matching multiple candidate patterns (`prevPatchedProxiedFetchJsOnly`, `origProxiedFetch`, `prevPatchedProxiedFetch`, `prevPatchedProxiedFetch3e5`) with `nextPatchedProxiedFetch`. Only applies if `isMultipartBundleKeepAlive` marker is absent.

  - **L800:** Comment introduces section 6e: routes broker TCP bridge HTTP and WebSocket paths directly to host bridge on `127.0.0.1:18404`. This is critical for RTX5's TCP bridge integration—API, WS, health, brand, history, and fix-ws endpoints must route to local bridge instead of Expo tunnel.

  - **L801:** Original `getTargetUrl`: simple protocol/port/host replacement without bridge detection.

  - **L802:** Previous patched `getTargetUrl`: adds `isBridge` regex matching `/api/`, `/ws`, `/health`, `/readiness`, `/livez`, `/readyz`, `/brand`, `/history`, `/fix-ws` paths, but lacks `__rtx5_` prefix support.

  - **L803:** Final patched `getTargetUrl`: extends regex to include `__rtx5_[a-z0-9_]+` paths (L803), ensuring RTX5-specific bridge endpoints route to `127.0.0.1:18404` instead of Expo tunnel. This prevents 404 errors when mobile app requests RTX5 bridge endpoints.

  - **L804–812:** Conditional replacement: tries `prevPatchedGetTargetUrl` first, then `origGetTargetUrl`, with `patchedGetTargetUrl`. Only applies if `__rtx5_[a-z0-9_]+` marker is absent.

  - **L814–819:** Patches WebSocket proxy creation call: changes `getTargetUrl(r.url)` to `getTargetUrl(r.url,true)` to indicate WebSocket context, ensuring WS requests get `ws:` protocol instead of `http:`.

  - **L821–822:** Comment explains: ensures proxied HTTP requests to local TCP bridge send loopback `Host` & `Origin` headers instead of public Expo tunnel hostname. This prevents CORS/host mismatches.

  - **L823–828:** Patches bridge target lookup: if target host is `127.0.0.1:18404`, sets `Host` and `Origin` headers to loopback address. Only applies if origin marker is absent.

  - **L830–834:** Writes patched source if `changed=true`, logs success message listing all patches applied.

  - **L836–838:** Comment introduces section 6f: patches Metro's `MultipartResponse.js` to emit JSON progress heartbeats every 4s during bundling/serialization, preventing iOS NSURLSession 60s timeout.

  - **L839–842:** Defines array of paths to check: root `metro` package and `@expo/metro`'s nested `metro` copy. This handles both installation scenarios.

  - **L843–937:** Loops through paths, reads source, and patches `MultipartResponse` class: (1) adds `_ended`, `_lastWriteAt`, `_lastProgress` state tracking, (2) creates `_clearKeepAlive` helper, (3) registers cleanup on `close`/`finish` events, (4) starts 4s interval timer to send JSON progress chunks if idle >4s, (5) calls `uncork()` to flush socket, (6) unrefs timer to prevent process hang, (7) updates `_lastProgress` on non-final JSON chunks, (8) sets `_ended=true` and clears timer on final chunk. This prevents iOS timeout during slow bundle serialization.

  - **L939–949:** Comment introduces patch for `@expo/cli`'s `AsyncWsTunnel.js`: falls back to legacy tunnel endpoint if Expo account tunnel setup fails on port 8081. Defines path to `AsyncWsTunnel.js`.

  - **L950–966:** Reads source, defines `beforeStart` (original code) and `afterStart` (patched code) for status change handler. The patch extracts `onStatusChange` callback to separate variable, allowing potential reuse or modification. The error message references Expo status page (`https://status.expo.dev/`).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Cloudflare DNS:** `1.1.1.1`, `8.8.8.8`, `1.0.0.1`, `8.8.4.4` (L764)
  - **Fallback IPs for `.on.expo.app`:** `104.18.20.213`, `104.18.21.213` (L764)
  - **Fallback IPs for `.boltexpo.dev`:** `172.67.219.71`, `104.21.65.231` (L764)
  - **TCP Bridge:** `127.0.0.1:18404` (L802, L803, L824)
  - **Bridge Paths:** `/api/`, `/ws`, `/health`, `/readiness`, `/livez`, `/readyz`, `/brand`, `/history`, `/fix-ws`, `__rtx5_[a-z0-9_]+` (L802, L803)
  - **Expo Status:** `https://status.expo.dev/` (L957, L964)
  - **Multipart Boundary:** `3beqjf3apnqeu3h5jqorms4i` (L789)
  - **Timeouts:** WebSocket handshake 30s (L764), fetch connect 300s (L789), keep-alive intervals 4s (L789, L892–903)

- **Strengths:**
  - **L764:** Multi-tier DNS fallback (system → Cloudflare → hardcoded IPs) provides robust resilience against ISP DNS failures.
  - **L773:** `missedHeartbeats` tolerance prevents premature socket termination during active data transfer (L773: `e.bufferedAmount>0` check).
  - **L789:** Multipart-aware keep-alive with preamble stripping handles both Android (JS) and iOS (multipart) bundle formats.
  - **L803:** Extended bridge regex (`__rtx5_[a-z0-9_]+`) ensures future RTX5 bridge endpoints are correctly routed.
  - **L824:** Loopback Host/Origin headers prevent CORS/host mismatch errors for TCP bridge requests.
  - **L839–842:** Checks both root `metro` and nested `@expo/metro` paths, handling different npm package structures.
  - **L892–906:** Keep-alive timer uses `unref()` to prevent Node.js process hang on exit.
  - **L932:** Idempotent patching via marker checks (`!includes('// RTX5 multipart keep-alive')`) prevents duplicate patches.

- **Issues, Bugs & Risks:**
  - **L764:** Hardcoded fallback IPs (`104.18.20.213`, `172.67.219.71`) are brittle—Cloudflare/Expo can change IPs without notice, causing silent failures.
  - **L764:** DNS resolver error handling is fragile—`try/catch` around `setServers` silently swallows errors, masking configuration issues.
  - **L773:** `missedHeartbeats<2` threshold may be too aggressive—on very slow networks, 2 missed heartbeats could still trigger premature termination.
  - **L789:** Multipart preamble stripping logic (L789: `boundaryIdx` loop) is complex and fragile—edge cases with partial boundary matches across chunks could cause data corruption.
  - **L802–803:** Bridge path regex is hardcoded—if RTX5 adds new bridge endpoints, regex must be manually updated.
  - **L824:** Loopback Host/Origin header override may conflict with other middleware expecting original headers.
  - **L897–902:** Keep-alive timer checks `Date.now() - this._lastWriteAt >= 4000` but doesn't account for clock skew or system time changes.
  - **L939–966:** AsyncWsTunnel patch is incomplete—only shows `beforeStart` and `afterStart` without the actual replacement logic, making it unclear how the legacy fallback is implemented.

- **Recommended Changes & Improvements:**
  - **L764:** Replace hardcoded IPs with dynamic lookup from a configuration file or environment variable, with fallback to hardcoded values only as last resort.
  - **L764:** Add logging when DNS fallback is triggered to aid debugging ISP issues.
  - **L773:** Increase `missedHeartbeats` threshold to 3 or make it configurable via context options.
  - **L789:** Add comprehensive unit tests for preamble stripping logic with edge cases (partial matches, empty chunks, boundary at chunk boundaries).
  - **L802–803:** Extract bridge path regex to a constant or configuration object for easier maintenance.
  - **L824:** Document the Host/Origin override behavior and its interaction with other middleware in comments.
  - **L897–902:** Use monotonic clock (`process.hrtime()` instead of `Date.now()`) to avoid clock skew issues.
  - **L939–966:** Complete the AsyncWsTunnel patch by showing the actual replacement code and testing the legacy fallback scenario.
  - **General:** Add configuration options (e.g., `RTX5_DNS_FALLBACK_ENABLED`, `RTX5_BRIDGE_HOST`) to allow customization without code changes.
  - **General:** Add comprehensive logging for all patch applications to aid troubleshooting and audit trail.


---
<!-- chunk:m02-c011 in=11407 out=5317 verified=true -->

## `scripts/patch-react-native-dev-middleware.js` (Lines 967–1616 of 2037)

- **Purpose:** This segment covers Patch 5's tail section (WS tunnel fallback logic), Patch 7 through 9c. It patches the `@expo/cli` package to: (1) handle transient network errors gracefully during Expo tunnel usage, (2) ensure clean process exit for Gradle Android builds, (3) configure ManifestMiddleware for single-bundle mode, (4) patch the expo-router splash screen handoff, (5) inject an HTTP/WS reverse proxy from Metro into a local TCP bridge at 127.0.0.1:18404, and (6) replace the expo-router entry-classic.js with a fully custom bootstrap entry that initializes OTA crash recovery, dev bridge URL rewriting, splash overlays, and deferred app loading.

- **Why We Use It:** These postinstall patches fix fundamental issues in Expo CLI and expo-router that cause build hangs, splash screen flashing, missing TCP bridge connectivity in Expo Go, and unhandled transient DNS failures. Without them, Gradle builds would hang indefinitely, the dev experience would show white screens, and the embedded Go binary TCP bridge would be inaccessible from Expo Go clients on iOS/LAN/tunnel connections.

- **Line-by-Line & Comment Walkthrough:**

  - **L967–977:** Inner try-catch for `getTunnelOptionsAsync()`. If the primary tunnel options retrieval fails (optError), it checks whether `useExpoAccount` is true and port is 8081, falling back to `getLegacyTunnelOptions(this.port)`. Otherwise, it re-throws the error. This provides graceful degradation for tunnel option retrieval.

  - **L978–992:** Outer try-catch wrapping `_wstunnel().startAsync()`. If starting the WebSocket tunnel fails with the new options (primaryError), it checks if `useExpoAccount && port === 8081 && tunnelOptions.apiUrl` exists, then retries with legacy tunnel options. Otherwise re-throws. This is a two-level fallback: first try new API, then fall back to legacy.

  - **L993:** Closing catch block that was already handled above.

  - **L994–998:** Guard check: only applies the patch if `'let tunnelOptions;'` is NOT already present (idempotency) AND `beforeStart` IS present in the source. Writes the replacement and logs success message for the AsyncWsTunnel fallback to legacy ws-tunnel.

  - **L1000–1009:** Comment block describing PATCH 6: patches `@expo/cli/build/src/utils/errors.js` so transient tunnel DNS/network errors log a warning instead of killing Metro. Defines the path to `errors.js` within node_modules.

  - **L1010–1011:** Checks if `expoCliErrorsJsPath` exists before reading it.

  - **L1012–1019:** Defines `beforeErrors` and `afterErrors` string templates. The `afterErrors` injects a check for specific error codes (`ENOTFOUND`, `EAI_AGAIN`, `ECONNRESET`, `ETIMEDOUT`) combined with known Expo tunnel hostnames (`.on.expo.app`, `.boltexpo.dev`, `.exp.direct`). When matched, it logs a warning and returns early, preventing Metro from crashing on transient network blips.

  - **L1020–1024:** Idempotency guard: only patches if `.on.expo.app` is NOT already present AND `beforeErrors` IS found. Replaces the error handler in the file and logs success.

  - **L1026–1031:** Comment block for PATCH 7: Clean process exit for `expo export:embed`. Awaits dev-server shutdown and exits with code 0 after bundling so Gradle release tasks never hang waiting on lingering background handles.

  - **L1032–1041:** Constructs path to `exportEmbedAsync.js` within `@expo/cli/build/src/export/embed/`.

  - **L1042–1057:** Checks existence, reads source, then applies two `.replace()` operations: (1) adds `await` before `devServerManager.stopAsync()` in the finally block, (2) replaces the process exit logic with `await new Promise((resolve) => setTimeout(resolve, 250)); process.exit(0)`. The `nextEmbedSource !== embedSource` guard ensures idempotency—only writes if changes were actually made.

  - **L1059–1065:** Comment block for PATCH 8: Configures `ManifestMiddleware.js` for single-bundle mode. Preserves relative manifest URLs when requested and sets `lazy: false` to stop Expo from splitting dynamic imports into redundant network bundles.

  - **L1066–1076:** Constructs path to `ManifestMiddleware.js` within `@expo/cli/build/src/start/server/middleware/`.

  - **L1077–1089:** Reads the manifest middleware source, applies two replacements: (1) changes `false` to `!!shouldUseRelativeManifestUrls` for the `mutateManifestWithAssetsAsync` call, (2) uses regex to replace `lazy: !_env.env.EXPO_NO_METRO_LAZY` with `lazy: false`. This disables Metro's lazy split-bundle behavior that was causing 1,000-2,500 duplicate module bundles per dynamic import.

  - **L1091–1098:** Comment block for PATCH 9: Covers immediate Frame-0 `X5StartupSplash`, Metro TCP bridge proxy, and Expo Router runtime stability fixes.

  - **L1099–1115:** PATCH 9, part 1: Patches `expo-router/build/renderRootComponent.js`. Replaces the deferred setTimeout-based splash hide + startTransition pattern with immediate `_splash.hideAsync?.()` and direct `registerRootComponent(Component)`. This ensures the X5StartupSplash renders immediately on Frame 0 instead of waiting for a setTimeout tick.

  - **L1117–1133:** PATCH 9b comment and path setup: Injects an HTTP + WebSocket reverse proxy into Metro's `MetroBundlerDevServer.js` forwarding broker/bridge paths to `127.0.0.1:18404`.

  - **L1134–1187:** Defines `prevAfterPrependManifest` — the "previous" version of the proxy code that was injected by an earlier iteration of this patch. This is the version WITHOUT `__rtx5_` support and without iOS Origin rewrite. It includes HTTP proxy middleware for `/api/`, `/ws`, `/health`, `/brand/`, `/history`, `/fix-ws` paths, plus WebSocket upgrade handling.

  - **L1188–1245:** Defines `afterPrependManifest` — the "new/upgraded" version that adds: (1) `__rtx5_[a-z0-9_]+` regex pattern for binary lane paths, (2) `isLocalBridgeBinaryWs` check for `/__rtx5_` paths, (3) Origin header rewriting to `http://127.0.0.1:18404` for binary WebSocket lanes. This is critical for iOS Origin validation.

  - **L1246–1255:** Patch application logic with three branches: (1) If `isLocalBridgeBinaryWs` already exists, skip (already upgraded). (2) If `prevAfterPrependManifest` exists (previous patch version), upgrade to new version. (3) If `beforePrependManifest` exists (unpatched), apply new version from scratch. Each branch logs a different message indicating which upgrade path was taken.

  - **L1257–1263:** Comment block for PATCH 9c: Replaces `expo-router/entry-classic.js` with custom Frame-0 bootstrap. Explains the initialization order: `@expo/metro-runtime` first, then `expo` (for WinterCG runtime), then custom proxy installation, then splash handling, then deferred qualified-entry evaluation.

  - **L1264–1289:** Constructs path to `entry-classic.js` and defines the full replacement source as a template string. The replacement imports: React, NativeModules/StyleSheet/TurboModuleRegistry/View, expo-constants, expo-splash-screen, expo-router's renderRootComponent, X5StartupSplash component, OTA crash recovery utilities, and OtaSafeRecoveryScreen.

  - **L1291–1296:** `wrapGlobalFetchForDevBridge()` function: Guards against double-wrapping by checking `__rtx5DevProxyWrapped` flag. Returns early if `activeDevBridgeRewriteHttp` is not a function or `globalThis.fetch` is not a function.

  - **L1297–1322:** The actual fetch wrapper: captures `origFetch`, stores the `rewriteHttp` function, and creates a `wrappedFetch` that handles string URLs, Request objects with `.url` property, and objects with `.href` property. Each path rewrites the URL through `rewriteHttp` before delegating to `origFetch`.

  - **L1323–1325:** Sets `__rtx5DevProxyWrapped = true` marker and assigns the wrapped fetch to `globalThis.fetch`.

  - **L1327–1331:** `installRtx5DevBridgeProxy()`: Idempotency guard via `globalThis.__rtx5DevBridgeProxyInstalled`. If already installed, just re-runs `wrapGlobalFetchForDevBridge()` (for lazy polyfill scenarios) and returns.

  - **L1332–1341:** Sets the installed flag. Determines if running in Expo Go via `Constants.appOwnership === 'expo'` or `Constants.executionEnvironment === 'storeClient'`. Only proxies in Expo Go, since standalone builds embed the native Go TCP bridge directly.

  - **L1343–1381:** Candidate URL collection: (1) Gets `scriptURL` from TurboModuleRegistry or NativeModules SourceCode. (2) Gets `experienceUrl` from Constants. (3) Checks multiple hostUri locations in Constants (expoGoConfig, expoConfig, manifest2.extra.expoClient, manifest2.extra.expoGo). Each is wrapped in try-catch for safety.

  - **L1383–1413:** URL parsing and proxy origin determination: Iterates candidates, parses with `new URL()` (with regex fallback), filters out localhost/127.0.0.1/::1, detects tunnel domains, and sets `proxyHttpOrigin` and `proxyWsOrigin`. Tunnel domains get `https:`/`wss:` protocols; others preserve original protocol.

  - **L1415–1419:** Early return if no valid proxy origins found. Defines `rewriteHttp`: replaces `127.0.0.1:18404` or `127.0.0.1:18414` URLs with `proxyHttpOrigin`.

  - **L1421–1430:** Defines `rewriteWs`: same pattern for WebSocket URLs, handling both string and object-with-href inputs.

  - **L1432–1433:** Assigns `activeDevBridgeRewriteHttp` and exposes `globalThis.__rtx5RewriteBridgeHttpUrl` for downstream consumers.

  - **L1435–1440:** Patches `XMLHttpRequest.prototype.open` to rewrite URLs through `rewriteHttp` before calling the original `open`.

  - **L1442–1444:** Calls `wrapGlobalFetchForDevBridge()` to wrap `globalThis.fetch` with the URL rewriting.

  - **L1444–1459:** Patches `globalThis.WebSocket` with a constructor that rewrites URLs through `rewriteWs`. Preserves prototype chain, static properties (CONNECTING, OPEN, CLOSING, CLOSED) for compatibility.

  - **L1460:** Catches and silently swallows all errors from the proxy installation.

  - **L1463–1471:** `installBridgelessRctEventEmitterCompat()`: Guards via `__rtx5RctEventEmitterCompatInstalled`. Checks for bridgeless mode (`RN$Bridgeless === true` and `RN$registerCallableModule` exists). Registers a no-op RCTEventEmitter to prevent crashes from missing native module in bridgeless mode.

  - **L1473–1474:** Calls `installRtx5DevBridgeProxy()` and `installBridgelessRctEventEmitterCompat()` at module evaluation time.

  - **L1475–1478:** Tries to install OTA fatal error interceptor and begin boot watch, silently catching any errors.

  - **L1480–1482:** Immediately hides the native splash screen, wrapped in try-catch.

  - **L1484–1485:** Defines `DeferredAppHost` component using `memo`. Creates state for `AppComp` initialized to `null`.

  - **L1487–1497:** useEffect body: Sets up async IIFE. Awaits `waitForOtaBootWatch()`. If cancelled or decision is 'recover', returns early without rendering the app.

  - **L1499–1510:** Re-verifies fetch proxy (in case polyfill replaced it), then starts `startupWarmup()` in a try-catch with console.warn on failure. Comment explains: starting reads BEFORE evaluating route tree so they complete underneath the longer route tree evaluation.

  - **L1511–1516:** Dispatches `prewarmStartupIo()` for AsyncStorage, SecureStore, and Go bridge status, wrapped in try-catch.

  - **L1517–1527:** Requires `expo-router/build/qualified-entry` and sets `AppComp`. On error, reports to Sentry and activates OTA safe recovery.

  - **L1529–1531:** Cleanup function sets `cancelled = true` for the async IIFE.

  - **L1534:** Returns `React.createElement(AppComp)` if AppComp exists, otherwise null.

  - **L1537–1538:** Defines `StartupSplashOverlay` component with `splashVisible` state initialized to true.

  - **L1540–1553:** useEffect: Hides native splash, sets `__rtx5BootstrapSplashActive = true`, exposes `__rtx5NotifyAppReady` callback that sets `splashVisible` to false. Cleanup sets `__rtx5BootstrapSplashActive = false`.

  - **L1555–1557:** Returns null when `splashVisible` is false.

  - **L1559–1573:** Returns View with absoluteFillObject styling, zIndex 99999, containing `X5StartupSplash` with `singleSplash: true` and an `onLayout` handler that tries to hide SplashScreen again.

  - **L1575–1587:** Defines `BootstrapApp` component. Uses `useSyncExternalStore` for OTA recovery state. useEffect sets `setOtaRecoveryHostMounted(true)` on mount and `false` on unmount.

  - **L1589–1595:** If `recovery.active` is true, renders `OtaSafeRecoveryScreen` inside a root-styled View.

  - **L1597–1603:** Otherwise renders root View containing `DeferredAppHost` (keyed by retryNonce for re-mount on retry) and `StartupSplashOverlay` (also keyed by retryNonce).

  - **L1605–1614:** StyleSheet definition: `root` with flex:1 and dark background `#0a0c10`, `overlay` with absoluteFillObject and zIndex 99999.

  - **L1616:** Calls `renderRootComponent(BootstrapApp)` to mount the application.

---

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **Target proxy port:** `127.0.0.1:18404` (TCP bridge) and `127.0.0.1:18414` (alternate bridge)
  - **Proxy path patterns:** `/api/*`, `/ws`, `/health`, `/readiness`, `/livez`, `/readyz`, `/brand/*`, `/history`, `/fix-ws`, `/__rtx5_[a-z0-9_]+`
  - **HTTP proxy:** Uses `http.request()` to `127.0.0.1:18404` with full request URL passthrough
  - **WebSocket upgrade:** Uses `net.connect(18404, '127.0.0.1')` for raw TCP tunneling
  - **Error response:** 502 status with JSON `{"error": "Local TCP bridge (127.0.0.1:18404) unavailable"}`
  - **Origin rewriting:** `/__rtx5_*` WebSocket paths get Origin rewritten to `http://127.0.0.1:18404`
  - **URL rewriting regex:** `/^https?:\/\/(?:127\.0\.0\.1|localhost):(?:18404|18414)(?=\/|$)/i` → proxy origin
  - **Tunnel domain detection:** `.on.expo.app`, `.boltexpo.dev`, `.exp.direct`
  - **Timeout:** 250ms delay before `process.exit(0)` in export:embed patch

---

- **Strengths:**
  - L994, L1020, L1053, L1085, L1111, L1246: Excellent idempotency guards using `includes()` checks before applying patches, preventing double-patching.
  - L1015: Specific error code and hostname filtering for transient network errors prevents false positives.
  - L1084: Regex-based replacement with `lazy: false` provides robust pattern matching for the manifest middleware.
  - L1107–1110: Immediate splash hide with `hideAsync?.()` optional chaining prevents crashes on undefined methods.
  - L1135: Comprehensive regex covering `/api/`, `/ws`, `/health`, `/readiness`, `/livez`, `/readyz`, `/brand/`, `/history`, `/fix-ws` ensures all bridge paths are proxied.
  - L1217, L1228–1232: `isLocalBridgeBinaryWs` check with Origin rewriting for `/__rtx5_*` paths solves iOS Origin validation issues.
  - L1246–1254: Three-way branching (already upgraded → skip, old version → upgrade, unpatched → apply) handles all patch state transitions gracefully.
  - L1293–1325: Fetch wrapper handles multiple input types (string, Request object, object with href) for comprehensive URL rewriting.
  - L1337–1339: Expo Go detection via `appOwnership` AND `executionEnvironment` covers all Expo Go client variants.
  - L1343–1381: Multiple candidate sources for Metro host URL (TurboModuleRegistry, NativeModules, Constants, manifest2) provides robust fallback chain.
  - L1452–1458: WebSocket patch preserves prototype chain and static constants for full compatibility.
  - L1463–1471: Bridgeless RCTEventEmitter compat prevents crashes in bridgeless mode.
  - L1489–1491: Comment explains deferred evaluation timing: startup warmup runs under route tree evaluation for parallelism.
  - L1500–1501: Re-verifies fetch proxy before startup warmup handles lazy polyfill replacement scenarios.
  - L1519, L1600–1601: `retryNonce` in component keys ensures clean remount on OTA recovery retry.

---

- **Issues, Bugs & Risks:**
  - L979: `_wstunnel()` appears to be a private/obfuscated Expo internal API; future Expo updates may rename this and break the patch.
  - L1046: The `replace()` assumes exact whitespace formatting (`    } finally{\n        devServerManager.stopAsync();\n    }`); any formatting change in Expo CLI breaks this.
  - L1050–1051: Same whitespace sensitivity issue with the second replace for process exit logic.
  - L1084: Regex `lazy:\s*!_env\.env\.EXPO_NO_METRO_LAZY` may not match if Expo changes variable naming.
  - L1108: The `renderRootComponent.js` replacement assumes specific whitespace and formatting; fragile across Expo versions.
  - L1133, L1188: The `prependMiddleware` patch assumes exact code structure; extremely fragile if Metro internals change.
  - L1146: `host: '127.0.0.1:18404'` hardcodes the host header; may conflict with proxy requirements.
  - L1151–1156: Error response is JSON but doesn't log the original error details for debugging.
  - L1294: `activeDevBridgeRewriteHttp` may be null if `installRtx5DevBridgeProxy()` hasn't run yet; the guard returns silently but this could mask initialization order bugs.
  - L1353: Regex test `/^https?:\/\//i` on scriptURL is redundant since the URL should already be absolute; may miss edge cases.
  - L1389: Filtering localhost/127.0.0.1/::1 is correct for LAN detection but may miss IPv6 loopback variants.
  - L1419: URL rewrite regex doesn't handle URLs with query parameters after the port correctly in all cases.
  - L1435–1440: XMLHttpRequest patch may conflict with other libraries that also patch XHR.
  - L1444–1459: WebSocket patch may break if other libraries expect to wrap WebSocket themselves.
  - L1460: Silent catch-all on proxy installation hides potential configuration errors.
  - L1493–1497: `waitForOtaBootWatch()` may hang indefinitely if the boot watch never resolves; no timeout mechanism.
  - L1516: Silent catch on `prewarmStartupIo()` may hide important initialization failures.
  - L1522–1527: Error handling for qualified-entry load reports to Sentry but doesn't provide user-visible feedback beyond `activateOtaSafeRecovery`.

---

- **Recommended Changes & Improvements:**
  - Add version-specific guards or checksums for all patched files to detect when Expo updates break patch assumptions.
  - Add logging to the silent catch blocks (L1460, L1516) with `console.warn` for debugging visibility.
  - Add a timeout mechanism (e.g., 5 seconds) to `waitForOtaBootWatch()` to prevent infinite hangs.
  - Document all patched file paths and their expected content hashes for automated patch validation.
  - Add unit tests that verify the patch logic works correctly with different Expo CLI versions.
  - Consider using a manifest file to track which patches have been applied and their versions.
  - Add explicit error messages (not just silent catches) when critical patches fail to apply.
  - Document the minimum/maximum compatible Expo SDK versions for each patch.
  - Add a "patch verification" mode that checks all patches are correctly applied before starting the dev server.


---
<!-- chunk:m02-c012 in=10370 out=4990 verified=true -->

## `scripts/patch-react-native-dev-middleware.js` (Lines 1617–2037 of 2037)

- **Purpose:** This is the final segment of a postinstall patching script that modifies files in `node_modules` for the RTX5 mobile trading terminal. It applies 4 distinct patches: (9c) `expo-router/entry-classic.js` for Frame-0 splash, (9d) `ExpoRoot.js` to stabilize linking option object references, (9e) `Redirect.js` to prevent duplicate replace dispatches, (9f) a stub for `router-store.js`, (10) forcing `lazy: false` across Metro bundler and Expo configs, (10c) JS serializer patch, (10d) async-require module resolution patch, (11) `expo-asset` lazy native module resolution with fallbacks, and (11b) React Native fetch fallback for older iOS runtimes.

- **Why We Use It:** These patches address known bugs and incompatibilities in upstream Expo/React Native packages that cause crashes, duplicate navigation dispatches, split-bundle download storms on Android, and native module resolution failures on older iOS runtimes. Without them, the app would experience boot crashes, excessive memory usage, and navigation glitches. This script runs during `postinstall` to ensure patches are reapplied after every `npm install`.

- **Line-by-Line & Comment Walkthrough:**

  - **L1617–1618:** Calls `wrapGlobalFetchForDevBridge()` and closes a template literal with backtick. This wraps global fetch functionality for the dev bridge integration.

  - **L1619–1624:** Reads `entryClassicPath` (expo-router's entry-classic.js), checks if content differs from `entryClassicSrc`, and writes patched version if needed. Logs patching of Frame-0 X5StartupSplash and deferred qualified-entry. The conditional write avoids unnecessary file system operations.

  - **L1626–1638:** **Patch 9d** hoists `DEFAULT_LINKING_OPTIONS = {}` as a module-level constant in `ExpoRoot.js`. Lines 1630-1633 replace the inline `linking = {}` default parameter with `linking = DEFAULT_LINKING_OPTIONS` to give `ContextNavigator` a stable object reference across renders, preventing unnecessary re-renders. Lines 1634-1637 verify the replacement occurred before writing.

  - **L1640–1687:** **Patch 9e** guards `<Redirect>` component in `expo-router/build/link/Redirect.js`. Lines 1645-1661 show the original code pattern. Lines 1662-1681 show the replacement that adds `const didRedirectRef = _react.useRef(false)` (L1666) and wraps `useFocusEffect` callback with `useCallback` using `!didRedirectRef.current` guard (L1668-1669). This prevents duplicate `router.replace()` dispatches when focus changes multiple times.

  - **L1689–1702:** **Patch 9f** creates a lightweight `router-store.js` stub at `expo-router/build/global-state/router-store.js`. Lines 1697-1699 check that the parent directory exists but the file doesn't. Line 1701 writes minimal stub `'"use strict";\nmodule.exports = { store: null };\n'` to prevent module-not-found errors from older modules probing this path.

  - **L1704–1710:** Comment block explaining **Patch 10**: forces single-bundle mode (`lazy: false`) to prevent split bundles that re-download thousands of duplicate modules over slow tunnels when Expo Go appends `lazy=true` on Android.

  - **L1713–1744:** **Patch 10** patches metro URL option parser. Lines 1713-1731 define array `metroParseBundleOptionsPaths` with two paths (standard metro and nested `@expo/metro/node_modules/metro`). Lines 1732-1743 iterate both paths, replace `lazy: getBoolQueryParam(searchParams, "lazy", false),` with `lazy: false,` to force single-bundle mode.

  - **L1746–1768:** **Patch 10b** patches `@expo/cli`'s `metroOptions.js`. Lines 1760-1763 replace `lazy: isTruthy(getStringParam('lazy') ?? 'false'),` with `lazy: false,` to enforce consistent behavior in the CLI middleware.

  - **L1770–1806:** **Patch 10c** patches `@expo/metro-config`'s JS serializer. Lines 1784-1790 replace conditional split path logic to only emit async paths for web workers. Line 1799-1800 simplifies condition from checking `asyncType === 'worker' || searchParams.get('lazy') === 'true'` to only `asyncType === 'worker'`, eliminating lazy split bundle paths.

  - **L1808–1832:** **Patch 10d** patches `expo/build/async-require/asyncRequireModule.js`. Lines 1818-1819 show target function signature. Lines 1820-1826 add logic to check if module already exists in bundle via `metroReq.getModules()` and `modules.has()` before attempting async load, short-circuiting with `return undefined` if found.

  - **L1834–1844:** Comment block explaining **Patch 11**: safe lazy native-module resolution for `expo-asset` to prevent `[runtime not ready]: Error: Cannot find native module 'ExpoAsset'` crashes when Expo Go client doesn't register the native module.

  - **L1845–1848:** Defines path to `expo-asset/build/ExpoAsset.js` and sets marker comment `'// RTX5 safe lazy ExpoAsset resolution'` for idempotency checks.

  - **L1849–1866:** Replacement code for `getAssetModule()` function. Lines 1854-1866 use lazy caching pattern with `cachedAssetModule` variable, attempting `requireOptionalNativeModule('ExpoAsset')` then `requireOptionalNativeModule('expoAsset')` as fallbacks. Comment on L1861 notes not caching null permanently to allow late-registered modules.

  - **L1868–1879:** `hashAssetKey()` function implementing FNV-like hash with dual hash values (`h1 = 0x811c9dc5`, `h2 = 5381`). Uses `Math.imul()` for 32-bit multiplication, returns 16-character hex string combining both hashes.

  - **L1881–1891:** `joinCacheUri()` helper normalizes cache directory URIs, handling `file://` prefix and trailing slash edge cases.

  - **L1893–1901:** JSDoc for `downloadAsync()` explaining MD5 hash matching behavior with Metro's asset metadata objects.

  - **L1902–1910:** `downloadAsync()` exported async function. Lines 1903-1906 attempt native asset module first. Lines 1908-1910 return file URLs directly without download if already local.

  - **L1912–1923:** Sanitizes `md5Hash` and `type` parameters, constructs `cacheFileId` and `fileName` using hash or URL-based keys. Lines 1914, 1919 use regex to strip unsafe characters (`/[^a-zA-Z0-9_-]/g`).

  - **L1925–1964:** **Fallback 1** using modern `expo-file-system` (`FileSystem`). Lines 1926-1931 check for `downloadFileAsync` and `FileSystemFile` functions. Lines 1934-1941 check existing file MD5 before download. Lines 1944-1957 attempt download with `{ idempotent: true }` option and retry with `undefined` 4th parameter for API compatibility.

  - **L1966–1996:** **Fallback 2** using legacy `ExponentFileSystem`. Lines 1967-1968 check for legacy module. Lines 1972-1982 use `getInfoAsync()` for MD5 checking. Lines 1985-1994 attempt `downloadAsync()` with various result format handling (string, object with uri property).

  - **L1998–2000:** **Final fallback** returns original URL if no native file downloader registered, keeping app bootable.

  - **L2002–2008:** Writes patched `ExpoAsset.js` and logs success message. Line 2004 checks `expoAssetSrc !== nextExpoAssetSrc` to avoid unnecessary writes.

  - **L2010–2030:** **Patch 11b** adds React Native fetch fallback for `expo/build/winter/runtime.native.js`. Lines 2014-2025 replace `install('fetch', ...)` with try-catch wrapper that falls back to `globalThis.fetch` if `./fetch` module fails. Line 2026 includes idempotency check via `!winterSrc.includes('rtx5RnFetchFallback')`.

  - **L2031–2037:** Empty lines at end of file.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - L1620, 1634, 1683, 2004, 2026: All patches include idempotency checks comparing source vs. patched content before writing, preventing redundant file operations.
  - L1630-1633: Stabilizing `DEFAULT_LINKING_OPTIONS` as module-level constant addresses React re-render performance issues.
  - L1666-1669: `didRedirectRef` pattern correctly prevents duplicate redirect dispatches using ref-based memoization.
  - L1854-1866: Lazy caching with `requireOptionalNativeModule` provides graceful degradation when native modules are absent.
  - L1914, 1919: Input sanitization with regex prevents path traversal and injection attacks in cache file names.
  - L1944-1957: Dual-argument `downloadFileAsync` call handles both old and new `expo-file-system` API signatures.

- **Issues, Bugs & Risks:**
  - L1697-1699: Only creates stub if parent directory exists (`fs.existsSync(path.dirname(routerStoreStubPath))`), but doesn't create parent directory if missing, potentially failing silently.
  - L1732-1744: Iterating hardcoded paths assumes specific directory structures that may change across Metro/Expo versions without clear version pinning.
  - L1868-1879: Custom hash implementation (`hashAssetKey`) may collide with Metro's built-in hash algorithm, potentially causing cache misses or incorrect cache hits.
  - L1950-1956: Empty `catch {}` blocks swallow errors silently without logging, making debugging difficult when downloads fail.
  - L2014-2025: Patch relies on exact string matching (`origInstallFetch`), making it fragile to whitespace or formatting changes in upstream code.

- **Recommended Changes & Improvements:**
  - Add error logging to empty `catch {}` blocks (L1950, 1962, 1984, 1994) to aid debugging.
  - Add version checks or compatibility tests before applying patches to detect upstream API changes.
  - Document which Expo/React Native versions these patches target and when they should be removed.
  - Consider using patch files or postinstall hooks that are automatically removed on `npm update` rather than permanent modifications.

---

## `scripts/run-all-tests.js` (Lines 1–128 of 128)

- **Purpose:** Test runner script that discovers all `*.test.ts` files under `src/` and `tests/` directories and executes them in batches of 24 files using Node's built-in test runner with `tsx` TypeScript executor. Designed to handle hundreds of test files while keeping Windows command lines manageable and isolating memory usage.

- **Why We Use It:** Batching prevents command-line length limits on Windows and provides memory isolation. Using `tsx` allows direct TypeScript execution without compilation step. Deterministic alphabetical ordering ensures reproducible test runs across environments.

- **Line-by-Line & Comment Walkthrough:**

  - **L1–15:** JSDoc header explaining script purpose (discovering and batch-executing TypeScript tests), rationale (batching for Windows compatibility and memory isolation), and usage (`npm test` or direct `node` invocation).

  - **L17–19:** Imports Node.js built-in modules: `existsSync`, `readFileSync`, `readdirSync` from `node:fs`, path utilities from `node:path`, and `spawnSync` from `node:child_process`. Uses modern `node:` prefix syntax.

  - **L21–24:** Defines constants: `PROJECT_ROOT` (current working directory), `TEST_ROOTS` array (`['src', 'tests']`), and `BATCH_SIZE` (24 files per batch). Comment explains these control test discovery scope and batching behavior.

  - **L26–38:** `collectTests` recursive function. Lines 28-37 iterate directory entries, recurse into subdirectories (L30-32), and collect project-relative paths of files ending in `.test.ts` (L34-36). Uses `readdirSync` with `withFileTypes: true` for efficient entry type checking.

  - **L40–45:** Collects test files from all roots defined in `TEST_ROOTS`, then sorts alphabetically (L45) for deterministic execution order across runs.

  - **L47–50:** Exits with error code 1 if no test files found, preventing silent test suite failures.

  - **L52–71:** Locates `tsx` CLI binary. Lines 53-54 construct path to `WORKSPACE_TOOLCHAIN.json`. Lines 57-70 read toolchain config, resolve tsx path from pinned workspace toolchain, verify version matches, and catch resolution errors silently.

  - **L73–80:** Fallback resolution of `tsx` from local `node_modules` if not found in workspace toolchain. Exits with helpful error message if `tsx` is missing.

  - **L82–119:** Main test execution loop. Line 85 iterates in `BATCH_SIZE` chunks. Lines 86-89 slice current batch and calculate batch number/count for logging. Lines 91-98 spawn `tsx --test --test-force-exit` with batch files. Lines 100-104 handle spawn errors. Lines 105-118 handle test failures, extracting failure summary lines (✖) and test location lines for concise output.

  - **L121–127:** Final exit logic. Lines 122-124 exit with code 1 if any batch failed. Line 127 logs success message with total test file count.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - L24: Configurable `BATCH_SIZE` (24) balances memory usage vs. process spawn overhead.
  - L45: Alphabetical sorting ensures deterministic test order across different environments.
  - L52-80: Dual-resolution strategy (workspace toolchain → local node_modules) provides flexibility for different deployment contexts.
  - L62-66: Version validation against `WORKSPACE_TOOLCHAIN.json` ensures team uses exact same tsx version.
  - L108-112: Failure summary extraction (`✖` and `test at` lines) provides concise output even when thousands of tests run.
  - L122-124: Accumulates failures across all batches rather than failing fast, providing complete test results.

- **Issues, Bugs & Risks:**
  - L31: No protection against infinite recursion if symbolic links create directory cycles.
  - L47-50: Exits immediately on zero tests, which may be problematic in CI environments where empty test suites should warn rather than fail.
  - L68: `require.resolve` with `paths` option may fail silently on some Node.js versions or configurations.
  - L93: Uses `--test-force-exit` flag which may not be available in all Node.js/tsx versions.
  - L110: Relies on specific emoji characters (`✖`) in output parsing, which may break if Node.js changes test output format.

- **Recommended Changes & Improvements:**
  - Add symbolic link detection to prevent infinite recursion in `collectTests`.
  - Make zero-test behavior configurable (warn vs. error) for CI compatibility.
  - Add version check for Node.js and tsx to ensure `--test-force-exit` support.
  - Consider making failure summary patterns configurable rather than hardcoded emoji matching.
  - Add timeout handling for hung test batches.

---

## `scripts/run-eas-cli.js` (Lines 1–82 of 82)

- **Purpose:** Cross-platform wrapper script that locates and executes Expo's `eas-cli` with passthrough arguments. Searches three locations in order: (1) pinned workspace toolchain, (2) global npm packages or local node_modules, (3) system PATH. Ensures all developers use the exact team-approved EAS CLI version for builds, updates, and store submissions.

- **Why We Use It:** EAS CLI is critical for Expo application builds and submissions. Version pinning prevents "works on my machine" issues caused by CLI version mismatches. Cross-platform support handles Windows-specific path resolution and binary naming (`eas.cmd` vs `eas`).

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Shebang line `#!/usr/bin/env node` enables direct execution on Unix-like systems.

  - **L3–18:** JSDoc header explaining script purpose (cross-platform EAS CLI wrapper), search order (workspace toolchain → npm globals → system PATH), and usage patterns (`npm run build:*`, `npm run submit:*`).

  - **L20–22:** Imports `node:fs`, `node:path`, and `node:child_process` using modern `node:` prefix syntax.

  - **L24–30:** Validates that caller provided at least one argument. Lines 27-30 exit with usage message if no arguments provided, preventing accidental execution.

  - **L32–46:** **Step 2**: Resolves `eas-cli` from workspace toolchain. Lines 33-34 construct path to `WORKSPACE_TOOLCHAIN.json` two directories up. Lines 36-45 read toolchain config, construct `toolRoot` path, resolve `eas-cli/bin/run` from toolchain's `node_modules`, and silently catch errors.

  - **L48–60:** **Step 3**: Fallback to global npm packages or project `node_modules`. Lines 50-54 construct Windows `APPDATA\npm\node_modules` path (with empty string fallback if `APPDATA` unset). Lines 55-59 resolve `eas-cli/bin/run` from global npm modules or current working directory, catching errors silently.

  - **L62–74:** **Step 4**: Spawn resolved CLI. Lines 63-68 spawn Node.js with resolved `easCliPath` if found. Lines 69-74 fall back to spawning `eas` or `eas.cmd` from system PATH, with platform-specific shell handling (`shell: process.platform === "win32"`).

  - **L76–79:** Handles spawn errors by logging error message and exiting with code 1.

  - **L81:** Exits with result status code or default 1 if status is null/undefined.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - L25-30: Argument validation prevents accidental no-op executions.
  - L32-46: Workspace toolchain resolution ensures team-wide version consistency.
  - L48-60: Dual fallback (global npm → local) provides flexibility for different installation scenarios.
  - L69: Platform-aware binary name handling (`eas.cmd` on Windows, `eas` elsewhere).
  - L72: Conditional shell spawning (`shell: process.platform === "win32"`) handles Windows PATH resolution correctly.
  - L67, 73: `stdio: "inherit"` provides transparent passthrough of EAS CLI output.

- **Issues, Bugs & Risks:**
  - L33: Hardcoded `path.resolve(__dirname, "..", "..", "WORKSPACE_TOOLCHAIN.json")` assumes specific directory structure (two levels up from script location).
  - L51: `process.env.APPDATA || ""` uses empty string fallback, which may cause unexpected path resolution on non-Windows systems.
  - L43, 56: `require.resolve` with `paths` option may fail on older Node.js versions without clear error messages.
  - L69: System PATH fallback may execute unexpected EAS versions if multiple installations exist.
  - No validation that resolved `eas-cli` version matches expected version (unlike `run-all-tests.js` which validates tsx version).

- **Recommended Changes & Improvements:**
  - Add version validation after resolving EAS CLI to ensure correct version is used.
  - Make workspace toolchain path configurable rather than hardcoded to `../../`.
  - Add platform detection warning when using empty APPDATA fallback.
  - Log which resolution path was used (toolchain vs. global vs. system) for debugging.
  - Consider adding `--version` flag check to verify EAS CLI availability before execution.


---
<!-- chunk:m02-c013 in=7520 out=4602 verified=true -->

## `scripts/run-tsx-cli.js` (Lines 1–67 of 67)
- **Purpose:** Cross-platform wrapper that locates and spawns `tsx` (TypeScript execution engine) to run `.ts` scripts and unit tests without a separate compile step. It prefers a pinned workspace toolchain version before falling back to local `node_modules/tsx`.
- **Why We Use It:** Used by `npm run test:quick`, `test:interaction`, `test:stability`, etc. Provides deterministic toolchain resolution across workspace setups, ensuring reproducible test execution regardless of developer environment.

- **Line-by-Line & Comment Walkthrough:**
  - **L1:** Shebang line for Node.js script execution in Unix-like environments.
  - **L3–L18:** Block comment documenting the script's purpose, usage patterns, and callers. Explains the fallback chain from workspace toolchain to local `node_modules/tsx`.
  - **L20–L22:** Imports `node:fs`, `node:path`, and `node:child_process`'s `spawnSync` for file system checks and synchronous process spawning.
  - **L24–L27:** Computes `projectRoot` (one level up from scripts/), `repositoryRoot` (one level up from projectRoot), and the expected `WORKSPACE_TOOLCHAIN.json` manifest path at the repository root.
  - **L29–L42:** Checks for a shared workspace toolchain manifest. If found, parses the JSON, resolves the toolchain directory, locates `tsx/cli`, validates the installed version matches the pinned `toolchain.tsx` version (exits with error on mismatch), and sets `tsxCliPath` via `require.resolve()`.
  - **L44–L52:** Fallback path: if no workspace toolchain exists, attempts to resolve `tsx/cli` from the project's local `node_modules/tsx`. Exits with error if not found.
  - **L54–L59:** Spawns the resolved `tsx` CLI via `process.execPath` with forwarded arguments. Sets `cwd`, `env`, and `stdio: "inherit"` for transparent passthrough.
  - **L61–L64:** Checks for spawn errors and exits with code 1 if any occurred.
  - **L66–L67:** Exits with the child process's exit status or 1 as default.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice.

- **Strengths:**
  - **L29–L42:** Excellent version validation prevents toolchain drift; fails loudly on mismatch.
  - **L44–L52:** Graceful fallback chain ensures script works in both workspace and standalone contexts.
  - **L54–L59:** `spawnSync` with `stdio: "inherit"` provides clean passthrough of stdout/stderr/exit codes.

- **Issues, Bugs & Risks:**
  - **L47:** **Critical Bug:** `tsxCliPath` is assigned without `let`, `const`, or `var` declaration. This creates an implicit global variable in non-strict mode or throws `ReferenceError` in strict mode. Should be `tsxCliPath = require.resolve(...)` or the variable should be declared at line 29 alongside `let tsxCliPath = ""`.
  - **L55:** **Critical Bug:** `tsxCliPath` is referenced at line 55 but was never properly assigned in the L44–L52 fallback block due to the L47 bug. The variable name `tsxCliPath` is used but undefined.
  - **L55:** **Bug:** References undefined variable `tsxCliPath` — the L47 assignment `tsxCliPath = require.resolve(...)` lacks a declaration keyword, making this a runtime error waiting to happen.
  - **L66:** **Bug:** References `result.status` but the variable `result` is never assigned — line 55 has `spawnSync(...)` but does not assign the return value to `result`. Should be `const result = spawnSync(...)`.

- **Recommended Changes & Improvements:**
  1. **L47:** Add `const` or `let` declaration: `const tsxCliPath = require.resolve("tsx/cli", { paths: [projectRoot] });`
  2. **L55:** Assign spawn result: `const result = spawnSync(process.execPath, [tsxCliPath, ...process.argv.slice(2)], { ... });`
  3. Consider adding JSDoc type annotations for IDE support.
  4. Add explicit error handling for `JSON.parse` on L31 and L35 in case of malformed JSON.

---

## `scripts/verify-bug-reports-nexa.ts` (Lines 1–124 of 124)
- **Purpose:** Diagnostic script that tests the Nexa broker's bug-report API contract from Node.js using the same broker discovery and report API functions as the mobile app. Supports read-only mode by default and optional smoke-test submission when explicitly configured.

- **Why We Use It:** Validates broker API integration contracts without requiring device UI testing. Used in CI/CD pipelines and pre-production validation to catch API contract regressions before they impact users.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L21:** Block comment documenting purpose, usage pattern, and environment variables (`RTX5_NEXA_ACCESS_TOKEN`, `RTX5_NEXA_BUG_REPORT_SMOKE`).
  - **L22–L24:** Imports Node.js modules: `fs` functions, `execFileSync` for git commands, and `path.resolve` for file paths.
  - **L26–L42:** `loadEnvFile()` function parses `.env` files, handling comments, blank lines, quoted values, and environment variable precedence (existing env vars take priority).
  - **L44–L45:** `main()` async function declaration with comment explaining it orchestrates broker discovery and endpoint validation.
  - **L47–L48:** Loads `.env.local` and `.env` files before importing app modules to ensure environment variables are populated.
  - **L49–L51:** Dynamic imports of app modules: `getBrokerDirectory`, `resolveBrokerEndpointSet`, `toBrokerServiceRoot`, `loadBugReportOptions`, `submitBugReport`.
  - **L52–L54:** Resolves output path, reads `package.json` and `app.json` for version metadata.
  - **L56–L64:** Constructs sanitized audit record with timestamp, git revision, package versions, and platform build numbers. Explicitly notes backend revision is "not exposed/verified".
  - **L66–L69:** Fetches broker directory and finds the Nexa broker by case-insensitive ID match.
  - **L70–L74:** Validates Nexa gateway exists, resolves endpoint set, extracts API base URL and config version.
  - **L75–L76:** Extracts optional access token and records authentication status.
  - **L78–L86:** Defines minimal authenticated HTTP helper that sets `Accept: application/json` header, adds `Authorization: Bearer` token if present, uses 180-second timeout, and logs requests.
  - **L88–L97:** Probes `/health` endpoint with 15-second timeout, records backend revision metadata (git_sha, commit, build_version, version fields) if available, catches errors gracefully.
  - **L99–L102:** Fetches bug-report categories/severities options, records whether reporting is enabled.
  - **L103–L113:** Conditional smoke-test submission: only executes when token exists, options.enabled is true, AND `RTX5_NEXA_BUG_REPORT_SMOKE === '1'`. Submits structured test report with title, description, category, severity, and context metadata.
  - **L114–L117:** Catches errors without printing arbitrary gateway bodies to prevent secret leakage.
  - **L119–L121:** Writes JSON report to disk and prints to stdout.
  - **L123–L124:** Invokes `main()` without await (fire-and-forget pattern).

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **GET `/health`**: Returns JSON with optional fields: `revision`, `git_sha`, `commit`, `build_version`, `version`. Timeout: 15s.
  - **GET bug-report options**: Via `loadBugReportOptions()`, returns `enabled`, `categories[]`, `severities[]`.
  - **POST bug report**: Via `submitBugReport()`, accepts `title`, `description`, `category`, `severity`, `context` object. Requires Bearer token auth. Timeout: 180s.

- **Strengths:**
  - **L10–L12:** Excellent security design: read-only by default, explicit opt-in for mutation via dual requirements (token + flag).
  - **L57–L64:** Comprehensive audit trail with git revision and version tracking for traceability.
  - **L79–L86:** Minimal HTTP helper abstraction reduces code duplication and ensures consistent error handling.
  - **L94–L96:** Defensive field extraction prevents crashes on missing metadata.
  - **L103–L113:** Triple-guard conditional (token + enabled + flag) prevents accidental report submission.

- **Issues, Bugs & Risks:**
  - **L123:** `void main()` pattern may cause unhandled promise rejections in some Node.js versions. Consider `main().catch(console.error)` or proper error handling.
  - **L52:** Hardcoded default output path `../.codex-artifacts/bug-report-nexa-validation.json` may fail if parent directory doesn't exist.
  - **L83:** `AbortSignal.timeout(180000)` is a very long timeout (3 minutes) for an API call; consider if this is appropriate for all environments.
  - **L114–L117:** Catch block swallows all errors including programming errors, making debugging difficult.

- **Recommended Changes & Improvements:**
  1. **L123:** Use `main().catch(err => { console.error(err); process.exit(1); })` for better error visibility.
  2. **L52:** Add directory existence check before writing, or use `mkdirSync` with `recursive: true`.
  3. **L83:** Document the rationale for 180s timeout or make it configurable.
  4. **L114:** Log error type and sanitized message for debugging without exposing secrets.

---

## `scripts/verify-candle-cache.ts` (Lines 1–82 of 82)
- **Purpose:** Standalone smoke check for in-memory OHLC candlestick cache helpers (`mergeHistoryIntoCandleCache` and `syncMergedCandleCache`) against the Zustand trading store. Verifies merge logic preserves wick extremes and idempotent sync behavior.

- **Why We Use It:** Validates critical price-display logic without requiring full app initialization or device testing. Ensures candle cache healing works correctly for chart rendering.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L20:** Block comment explaining purpose, usage, and domain terminology (OHLC candle, M1 interval).
  - **L22:** Imports Node.js `assert/strict` module for assertions.
  - **L24–L28:** Imports Zustand store `useTradingState` and candle cache functions `mergeHistoryIntoCandleCache`, `syncMergedCandleCache`.
  - **L30–L36:** `resetStore()` helper clears all cached candle maps by setting `candles: {}` in the Zustand store state.
  - **L38–L39:** `main()` function declaration with comment explaining it runs both healing and idempotent sync assertions.
  - **L40:** Resets store before testing to ensure clean state.
  - **L42–L50:** Defines test data: `cachedCandles` (2 bars) and `recentHistory` (2 bars) with EURUSD M1 OHLCV data.
  - **L52–L53:** Sets initial candle history via Zustand store, then merges fresh history via `mergeHistoryIntoCandleCache()`.
  - **L55–L59:** Asserts merge result preserves widest high/low wicks (L56: high 1.14 from history vs 1.15 from cache → 1.14 kept; L57: low 1.07 from history overrides 1.08 from cache).
  - **L61–L66:** Defines `mergedSeries` test data for idempotent sync verification.
  - **L68–L71:** Tests `syncMergedCandleCache()`: returns `true` when data changes, `false` when already identical.
  - **L73:** Prints success message.
  - **L76–L81:** Wraps `main()` in try/finally to ensure store reset even on failure.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** None in this slice (pure in-memory test).

- **Strengths:**
  - **L30–L36:** Clean state isolation via `resetStore()` prevents test interdependence.
  - **L42–L50:** Well-documented test data with clear OHLCV structure.
  - **L55–L59:** Explicit assertion of wick preservation logic validates critical trading display correctness.
  - **L68–L71:** Idempotent sync verification prevents redundant store updates.
  - **L76–L81:** Try/finally ensures cleanup even on assertion failures.

- **Issues, Bugs & Risks:**
  - **L32:** `setState` with spread operator `...state` may cause issues if store has non-serializable state or complex nested structures.
  - **L52:** `setCandleHistory` is called but not documented — unclear if this is a Zustand action or direct state mutation.
  - **No async handling:** If `mergeHistoryIntoCandleCache` or `syncMergedCandleCache` are async, this test will fail silently.

- **Recommended Changes & Improvements:**
  1. **L32:** Document expected state shape or use explicit state slicing instead of spread.
  2. Add JSDoc comments explaining expected behavior of `mergeHistoryIntoCandleCache` and `syncMergedCandleCache`.
  3. Consider adding more edge cases: empty arrays, single candle, duplicate timestamps.
  4. Add timeout wrapper in case store operations hang.

---

## `scripts/verify-guest-flow-nexa.ts` (Lines 1–87 of 87)
- **Purpose:** Read-only diagnostic script that checks unauthenticated ("guest") market-data endpoints for the Nexa broker. Probes `/health`, `/broker/config`, `/instruments`, and `/quotes` endpoints and saves JSON evidence report.

- **Why We Use It:** Validates anonymous market-data access without requiring trader credentials. Used in CI/CD to catch broker directory or endpoint configuration issues before deployment.

- **Line-by-Line & Comment Walkthrough:**
  - **L1–L17:** Block comment documenting purpose, usage, and the four probed endpoints. Explicitly states "Never registers accounts or places trades."
  - **L19–L21:** Imports Node.js modules: `fs` functions, `path.resolve`, `execFileSync`.
  - **L23–L39:** `loadEnvFile()` function — identical implementation to `verify-bug-reports-nexa.ts` (code duplication).
  - **L41–L42:** `main()` async function with comment explaining it runs read-only broker discovery and endpoint checks.
  - **L44–L47:** Loads `.env.local` and `.env` files, then dynamically imports `getBrokerDirectory` and `createPublicBrokerContext`.
  - **L49–L53:** Constructs evidence object with timestamp, git revision, candidate build status, app version, reference commits, environment configuration, and incomplete check notes.
  - **L55–L61:** Discovers Nexa broker, finds its record, resolves endpoint set via `createPublicBrokerContext()`, records all resolved endpoints (apiBase, extendedApiBase, feedWsBase, candleWsBase, feedBrokerId, configVersion).
  - **L63–L76:** Probes four endpoints in loop: `/health` (uses root path), `/broker/config?broker_id=Nexa`, `/instruments`, `/quotes`. Each has 12s timeout, uses `credentials: 'omit'`, sets `X-Broker-ID` header.
  - **L66:** Special path handling: `/health` strips `/api/v2` suffix from base URL, others use base URL directly.
  - **L68:** Fetch with `credentials: 'omit'` ensures no cookies sent, `X-Broker-ID` header for broker routing.
  - **L71:** Extracts revision metadata from health response.
  - **L72:** Extracts registration capability flags from config response.
  - **L73:** Extracts row counts for instruments/quotes responses, handles both array and object response shapes.
  - **L74–L75:** Records probe results, handles errors gracefully.
  - **L77–L78:** Records probe results and summary status.
  - **L79:** Catch block for discovery failures.
  - **L81–L84:** Creates output directory recursively, writes JSON report to `../.codex-artifacts/guest-flow-nexa-validation.json`, prints to stdout.
  - **L86–L87:** Invokes `main()` without await.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **GET `/health`**: Root path (strips `/api/v2`). Returns JSON with `revision`, `git_sha`, `commit`, `version`, `build_version`. Timeout: 12s.
  - **GET `/broker/config?broker_id=Nexa`**: Returns JSON with `registration_enabled`, `demo_registration_enabled`. Timeout: 12s.
  - **GET `/instruments`**: Returns array of instruments or object with `instruments`/`data` keys. Timeout: 12s.
  - **GET `/quotes`**: Returns array of quotes or object with `quotes`/`data` keys. Timeout: 12s.
  - **Headers:** `X-Broker-ID: <brokerId>`, `Accept: application/json`, `credentials: 'omit'`.

- **Strengths:**
  - **L13:** Explicit "Never registers accounts or places trades" ensures read-only safety.
  - **L50–L53:** Comprehensive evidence object with reference commits for traceability.
  - **L61:** Records all resolved endpoints for debugging endpoint resolution issues.
  - **L68:** `credentials: 'omit'` prevents cookie leakage in diagnostic context.
  - **L73:** Handles multiple response shapes (array vs object) for robustness.
  - **L82:** `mkdirSync` with `recursive: true` prevents directory-not-found errors.

- **Issues, Bugs & Risks:**
  - **L23–L39:** Code duplication: `loadEnvFile()` is identical to `verify-bug-reports-nexa.ts`. Should be extracted to shared utility.
  - **L50–L53:** Hardcoded reference commits (`4736f223...`, etc.) will become stale and require manual updates.
  - **L66:** Complex URL manipulation `context.apiBase.replace(/\/api\/v2$/, '')` is fragile and assumes specific URL structure.
  - **L86:** `void main()` pattern may cause unhandled promise rejections.

- **Recommended Changes & Improvements:**
  1. Extract `loadEnvFile()` to shared utility module (e.g., `scripts/utils/loadEnv.ts`).
  2. **L50–L53:** Remove hardcoded reference commits or make them dynamically fetched from git.
  3. **L66:** Use dedicated function for health URL construction instead of regex replacement.
  4. **L86:** Use `main().catch(err => { console.error(err); process.exit(1); })` for better error handling.
  5. Add JSDoc comments explaining expected response shapes for each endpoint.


---
<!-- chunk:m02-c014 in=9129 out=2170 verified=true -->

## `scripts/xprem-rollback.js` (Lines 1–584 of 584)
- **Purpose:** An operational Node.js CLI script for managing the Over-The-Air (OTA) rollback process for the XPrem self-hosted server (`otadeploy.yopips.com`). It allows developers and operators to instantly revert OTA bundle states to previously archived snapshots if a newly published release causes crashes in production.
- **Why We Use It:** Providing a rapid rollback mechanism is critical for maintaining high availability for live trading operations. This script leverages the same multipart upload and verification pipelines as the standard `update:xprem` script to ensure safety and consistency. It automatically manages a 5-release snapshot archive, keeping the local repository clean while providing a safety net for emergency reverts.
- **Line-by-Line & Comment Walkthrough:**
    - **L1–L27:** Defines the script's entry point and purpose. The comments explain that it enables a "fast 1-command OTA rollback" using archived snapshots without needing to re-run Metro (`expo export`).
    - **L28–L30:** Imports core Node.js modules: `fs` for filesystem operations, `path` for path resolution, and `crypto` for generating random boundaries for multipart uploads and unique publish group IDs.
    - **L32–L36:** Defines constants. `SNAPSHOT_DIR_NAME` (`.xprem-snapshots`) stores the archived bundles, and `MAX_SNAPSHOTS_TO_KEEP` (5) limits disk usage by pruning older archives.
    - **L38–L58:** Implements a manual parser for the `.env` file to load configuration values (tokens, server URLs) without external dependencies like `dotenv`.
    - **L60–L76:** Implements `collectSnapshotRelativeFiles`. It extracts file paths from the export `metadata.json` but explicitly filters out `.map` files (L75) to keep the rollback snapshots compact, as sourcemaps are not required for runtime execution on mobile devices.
    - **L78–L81:** Implements `sanitizeVersionDirName` to ensure version strings are safe for use as directory names, replacing illegal characters with underscores.
    - **L87–L111:** Implements `saveReleaseSnapshot`. It validates that the source `dist/` directory contains the required `metadata.json` and `expoConfig.json` files before proceeding.
    - **L113–L133:** Copies files from the source `dist/` into the snapshot directory. It uses `fs.rmSync` with `force: true` to clear any existing snapshot for the same version, ensuring a clean state.
    - **L141–L151:** Generates a `snapshot.json` manifest for the archived version, recording metadata like the `createdAt` timestamp, `commitHash`, and total file sizes.
    - **L153–L159:** Pruning logic: calls `listReleaseSnapshots` to get all local archives and deletes any beyond the `maxToKeep` limit.
    - **L167–L206:** Implements `listReleaseSnapshots` to list valid local rollback snapshots, sorted by `createdAt` (newest first).
    - **L208–L241:** Implements `resolveRollbackTarget`. If no specific version is requested, it attempts to find the snapshot that differs from the current live store version (the "previous" version).
    - **L243–L253:** Implements `runWithConcurrency` to handle file uploads in parallel, limited by a configurable concurrency level to prevent network saturation.
    - **L255–L296:** Implements `uploadSnapshotFileMultipart`. It constructs a multipart/form-data body using `crypto.randomBytes` for the boundary and implements a retry loop (up to 4 attempts) with exponential backoff for network failures.
    - **L298–L338:** Implements `fetchLiveStoreVersions` to query the XPrem server for the currently live manifest versions on Android and iOS. It includes internal error handling to prevent the rollback from crashing if the server is unreachable during the initial check.
    - **L340–L348:** Initializes the `main` execution flow, loading configuration from `.env` and setting defaults for the `channel` and `appId`.
    - **L350–L360:** Implements argument parsing for flags like `--to`, `--list`, and `--dry-run` using helper functions `getFlagValue` and `hasFlag`.
    - **L362–L369:** Maps CLI flags to internal variables, including `requestedPlatforms` (defaults to all) and `uploadConcurrency` (defaults to 6).
    - **L371–L381:** Handles the `--capture-current` flag, which allows users to manually snapshot an existing `dist/` folder using `verifyReleaseVersionsMatch`.
    - **L383–L411:** Implements the `--list` mode, which prints the live store status and all locally archived snapshots to the console.
    - **L413–L448:** Calculates the `currentLiveVersion` and `rollbackTarget`, then logs a detailed "Plan" object showing exactly what will be rolled back and which runtimes will be affected.
    - **L450–L457:** Validates the rollback plan and ensures a valid `EOO_TOKEN` is present in the environment before attempting any server communication.
    - **L459–L468:** Generates a unique `publishGroupId` (UUID) for the rollback operation to ensure atomic updates across the store.
    - **L470–L496:** Uploads the archived files. It calls `requestUploadUrl` on the server and then uses `runWithConcurrency` to push the bundle files.
    - **L498–L517:** Marks the update as uploaded on the server. It handles status code `406` (identical content) gracefully by marking the status as `identical` rather than an error.
    - **L519–L542:** Verification step: calls `prewarmManifestAndBundle` to ensure the rolled-back version is actually available and functional on the server.
    - **L559–L566:** Summarizes the results. If any "required" store runtime (e.g., the main Play Store track) failed to roll back, it exits with a non-zero code to signal failure to CI/CD systems.
    - **L569–L576:** Exports internal functions to allow other scripts (like `update:xprem.js`) to reuse the snapshot logic.
    - **L578–L584:** The main entry block, calling `main()` and handling top-level errors.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
    - **Manifest Check:** `GET https://otadeploy.yopips.com/manifest` (L308)
        - **Headers:** `expo-platform`, `expo-runtime-version`, `expo-channel-name`, `expo-protocol-version`.
    - **Request Upload URL:** `POST https://otadeploy.yopips.com/{appId}/requestUploadUrl/{branch}` (L471)
        - **Query Params:** `runtimeVersion`, `platform`, `commitHash`, `publishGroup`.
        - **Body:** JSON containing `fileNames` and `message`.
    - **File Upload:** `PUT` to `uploadReq.requestUploadUrl` (provided by server response) (L271)
        - **Protocol:** Multipart/form-data.
    - **Mark Uploaded:** `POST https://otadeploy.yopips.com/{appId}/markUpdateAsUploaded/{branch}` (L498)
        - **Query Params:** `platform`, `updateId`, `runtimeVersion`.
- **Strengths:**
    - **Robustness:** Uses `crypto.randomBytes` for multipart boundaries to avoid collisions (L258).
    - **Resilience:** Implements retry logic with exponential backoff for all network calls (L269, L293).
    - **Efficiency:** Uses `runWithConcurrency` to parallelize uploads while limiting the maximum number of concurrent connections (L245).
    - **Safety:** Prunes old snapshots to prevent local storage bloat (L153).
    - **Verification:** Automatically verifies the rollback success by re-fetching the manifest (L519).
- **Issues, Bugs & Risks:**
    - **Manual Env Parsing (L38-58):** Using a custom regex-based parser for `.env` files can be brittle. It may fail on complex values (e.g., multi-line strings or unusual characters) compared to standard libraries.
    - **Missing Input Validation (L363):** If a user provides an invalid `--platform` string (e.g., `--to 1.0.0 --platform web`), the script might throw a confusing error later during the upload loop (L470) if `runtimeListByPlatform` is not properly populated or handled.
    - **Global State Dependency (L341):** Relies on `./xprem-update.js` being present and correctly structured. This tight coupling means changes to the update script can break the rollback script.
- **Recommended Changes & Improvements:**
    - **Standardize Env Loading:** Replace the manual `parseEnvFile` with `dotenv` (which is likely already a project dependency) for better reliability.
    - **Pre-flight Validation:** Add a check at L364 to ensure the `--platform` value is one of the known valid platforms (`android`, `ios`) and exit early if not.
    - **Refactor Coupling:** Consider moving shared logic (manifest parsing, multipart upload) into a shared utility module to decouple `xprem-rollback.js` from `xprem-update.js`.


---
<!-- chunk:m02-c015 in=11434 out=5046 verified=true -->

## `scripts/xprem-update.js` (Lines 1–650 of 829)

- **Purpose:** This is the sole publish orchestration script for the RTX5 mobile app's Over-The-Air (OTA) update pipeline. It replaces Expo's hosted EAS Update with a self-hosted XPrem OTA server (`otadeploy.yopips.com`). The script bundles JavaScript via `expo export`, uploads bundles and assets to the XPrem API via presigned multipart PUT URLs, activates each release, and then pre-warms the CDN cache by fetching the manifest and launch asset back from the server. It supports both Android and iOS, handles multiple runtime fingerprint hashes per platform (to ensure existing installed app binaries receive updates), and includes Sentry source map upload integration.

- **Why We Use It:** The RTX5 trading terminal requires controlled, self-hosted OTA updates rather than Expo's EAS infrastructure. This script: (1) allows fine-grained control over which runtime fingerprints receive updates (critical for a financial trading app where stale bundles can cause UI/contract mismatches), (2) supports a private XPrem server with presigned upload URLs for security, (3) enforces version consistency across `VERSION`, `app.json`, and `appDisplayVersion.ts` to prevent shipping mismatched builds, and (4) integrates with Sentry for Hermes bytecode source map symbolication. It is invoked by CI/CD pipelines or manually by developers via `npm run update:xprem`.

- **Line-by-Line & Comment Walkthrough:**

  - **L1:** Shebang line (`#!/usr/bin/env node`) — marks this as an executable Node.js script, allowing direct execution via `./scripts/xprem-update.js` or `npm run` scripts.

  - **L3–37:** Block comment documentation — describes the script's purpose, flow (load env → resolve fingerprints → export → upload → mark live → pre-warm), CLI flags (`-m`, `--platform`, `--branch`, `--output-dir`, `--runtime-version`, `--skip-bundler`, `--upload-rate`), and environment variables (`EOO_TOKEN`, `RX5_TOKEN`, `XPREM_APP_ID`, `XPREM_MANIFEST_URL`, `RELEASE_CHANNEL`, `XPREM_BRANCH`, `RTX5_FORCE_RUNTIME_VERSION`). This serves as inline documentation for developers.

  - **L39–42:** Requires `fs`, `path`, `crypto`, and `child_process` (`execFileSync`, `spawnSync`). These are all Node.js built-in modules, meaning the script has zero external npm dependencies for its core logic, which is important for CI reproducibility.

  - **L44–45:** Computes `projectRoot` as one directory above the script (`..`), and `envFilePath` as `.env` within the project root. This assumes the script lives in a `scripts/` subdirectory.

  - **L47–68:** `parseEnvFile()` — a minimal `.env` parser with no external dependencies (`dotenv` is not used). It handles: missing file (returns `{}`), comment lines (`#`), empty lines, key-value splitting at first `=`, and single/double-quoted value stripping. **Bug note on L52 vs L58:** The loop variable on L52 is `rawLine` and L53 trims it into `line`, but L58 references `line.slice(...)` — this is correct since `line` was assigned on L53. However, L58 also references a variable `line` that shadows the outer scope correctly.

  - **L70–81:** Environment variable merging: `.env` file values are loaded, then `process.env` is spread on top (shell environment wins). Defaults are applied: `EXPO_PUBLIC_APP_ENV` defaults to `'production'`, `EOO_TOKEN` falls back to `RX5_TOKEN`, `RELEASE_CHANNEL` falls back to `XPREM_CHANNEL` then `'yoforex-rtx5'`, `XPREM_APP_ID` falls back to a hardcoded UUID `'b83d7191-d5ac-4b58-b850-8979759fe290'`, and `XPREM_MANIFEST_URL` defaults to `'https://otadeploy.yopips.com/manifest'`.

  - **L83–95:** CLI argument parsing. `getFlagValue()` supports both `--flag value` and `--flag=value` syntaxes. It iterates through `process.argv.slice(2)` checking each alias in the provided flags array. Returns `null` if not found.

  - **L97–98:** `hasFlag()` — boolean switch detection for flags like `--skip-bundler`.

  - **L100–102:** Constants: `EXPECTED_PRODUCTION_BRANCH` = `'rtx5-production'`, `LIVE_APP_STORE_IOS_RUNTIME_VERSION` = `'d2f49cde3b49221dae8d65aa4c2b29b64e3c336c'` (the hash for App Store v1.1.70 Build #43), and `MIN_VALID_BUNDLE_BYTES` = 10,240 bytes (10 KB minimum for a valid bundle).

  - **L104–109:** CLI flag resolution: `branch` defaults to `XPREM_BRANCH` env or `rtx5-production`; `platformArg` defaults to `'all'`; `outputDir` defaults to `'dist'`; `customRuntimeVersion` is optional; `skipBundler` reuses existing `dist/`; `uploadConcurrency` defaults to 6 with a minimum of 1.

  - **L111–115:** XPrem API URL derivation: strips trailing slashes and `/manifest` suffix from `manifestUrl` to get `serverUrl`. `appId` and `token` are read from the merged env.

  - **L117–128:** `safeGit()` — runs git commands safely, returning empty string on failure. Uses `execFileSync` with stdout piped and stderr ignored. This prevents git metadata failures from crashing the publish.

  - **L130–137:** Resolves `commitHash` from git (or `'unknown'`), `message` from `-m`/`--message` flag or last git commit message (or fallback string), and `requestedPlatforms` from `--platform` flag (defaulting to both `['android', 'ios']`).

  - **L139–158:** `KNOWN_ACTIVE_RUNTIME_VERSIONS` — a map of platform → array of runtime fingerprint hashes for all known live production binary builds. The comment on L140 explains the critical ordering: "Live App Store binaries MUST come first so an unbuilt local fingerprint can never block production delivery." Android has 7 hashes (Builds #102, #101/#46, #44, local current, and 3 legacy), iOS has 5 hashes (App Store #43, #42, and 3 others including Xcode 26 + expo-haptics).

  - **L160–172:** `REQUIRED_LIVE_STORE_RUNTIMES` — a stricter subset using `Set` for O(1) lookup, marking which runtimes MUST succeed for exit code 0. These are the "live store" binaries that end users actually have installed. Android includes 4 entries, iOS includes 2 entries.

  - **L174–175:** `isRequiredStoreRuntime()` — determines if a runtime is required. When `customRuntimeVersion` or `RTX5_FORCE_RUNTIME_VERSION` is set, all runtimes are treated as required (force override mode). Otherwise, checks membership in the `REQUIRED_LIVE_STORE_RUNTIMES` set.

  - **L177–206:** `verifyReleaseVersionsMatch()` — cross-checks three version sources: `VERSION` file, `app.json` → `expo.version`, and `src/config/appDisplayVersion.ts` → `APP_DISPLAY_VERSION` (extracted via regex). Throws on missing versions or mismatch between any two sources. This prevents version skew between the display version shown to users and the actual build metadata.

  - **L208–240:** `runPreflightGuards()` — validates: (1) `EOO_TOKEN` is present (L210–212), (2) `EXPO_PUBLIC_DISABLE_OTA_UPDATES` is not `'true'` (L214–218 — a safety check to prevent accidentally shipping a config that permanently disables OTA), (3) versions match via `verifyReleaseVersionsMatch()` (L220), (4) warns if branch is not `rtx5-production` (L222–226), (5) warns if forced runtime version excludes the live App Store binary (L228–237). Returns the expected version string.

  - **L242–264:** `resolveRuntimeVersion()` — resolves the native runtime fingerprint. If `customRuntimeVersion` is set, uses it directly. Otherwise, tries `RTX5_FORCE_RUNTIME_VERSION` env, then falls back to running `expo-updates/bin/cli.js runtimeversion:resolve` as a child process. Parses JSON output and throws if `runtimeVersion` is missing.

  - **L266–282:** `resolveTargetRuntimeVersions()` — combines known live fingerprints with the locally-resolved primary fingerprint, deduplicating via `Set`. If local resolution fails but known fingerprints exist, it warns and continues (graceful degradation). The deduplication uses `[...new Set([...known, ...(primary ? [primary] : [])])]`.

  - **L284–302:** `extractManifestFromResponseText()` — handles two response formats: raw JSON (starts with `{`) and Expo's multipart/mixed response body (regex matches `{"id":"..."` pattern). Returns `null` on parse failure. This is needed because the XPrem server may return different content types.

  - **L304–402:** `prewarmManifestAndBundle()` — async function that verifies the deploy was successful by: (1) fetching the manifest from `manifestUrl` with comprehensive Expo protocol headers (L313–325: `Expo-Platform`, `Expo-Runtime-Version`, `Expo-Protocol-Version: 1`, `Expo-API-Version: 1`, `Expo-Updates-Environment: BARE`, `expo-channel-name`, `expo-app-id`, `xprem-branch`), (2) checking HTTP 200 (L326), (3) extracting manifest JSON (L333), (4) checking for `noUpdateAvailable` (L343), (5) verifying `extra.expoClient.version` matches expected (L349–354), (6) fetching `launchAsset.url` (L356–377), (7) validating bundle size > 10KB (L380–385), (8) logging verification with timing (L387–389). Uses dependency injection via `fetchImpl` parameter for testability.

  - **L404–468:** `exportBundle()` — runs `expo export` (unless `--skip-bundler`), generates `expoConfig.json` via `expo config --json --type public`, and normalizes Windows backslashes in `metadata.json` for cross-platform path compatibility. The normalization on L453–464 replaces `\\` with `/` in both `bundle` paths and `assets[].path` entries. Returns the metadata object.

  - **L470–484:** `collectPlatformFileNames()` — builds a deduplicated set of file paths to upload: `metadata.json`, `expoConfig.json`, the platform's bundle file, and all asset paths. Uses `Set` for deduplication and normalizes backslashes.

  - **L486–534:** `uploadFileMultipart()` — uploads a single file via presigned PUT URL with `multipart/form-data`. Constructs the multipart body manually using `Buffer.concat([header, fileBuffer, footer])`. Includes retry logic: up to 4 attempts with linear backoff (`attempt * 1000ms`). Adds `Authorization: Bearer ${token}` and `Content-Length` headers.

  - **L536–547:** `runWithConcurrency()` — a simple async worker pool. Uses `Array.from({ length: Math.min(limit, items.length) })` to create N concurrent runners, each pulling items from a shared index. Note: this relies on JavaScript's single-threaded event loop for the `index` increment — it's safe because `while` loops with `await` are cooperative.

  - **L549–605:** `uploadSentrySourceMaps()` — optional best-effort Sentry source map upload. Checks for `SENTRY_AUTH_TOKEN`, resolves `@sentry/expo-upload-sourcemaps/cli.js`, configures org/project/URL from env (defaults: `yoforex`/`rtx5-mobile`/`sentry.io`), and spawns the CLI. Non-zero exit codes produce warnings but don't fail the publish (L598–601). Uses `@sentry/cli/js/helper` for executable path resolution with fallback.

  - **L607–650:** `main()` async function — orchestrates the full pipeline: (1) runs preflight guards (L610), (2) logs publish config (L612–620), (3) resolves target runtime versions per platform (L623–628), (4) warns if live App Store runtime is missing from resolved targets (L630–637), (5) exports bundles and generates metadata (L640), (6) uploads Sentry source maps (L642), (7) generates a UUID `publishGroupId` for grouping deploys (L643), (8) iterates platforms and runtime versions for upload (L648–650). The code is truncated at L650, with the upload/activate/verify loop continuing beyond the provided slice.

- **Backend URLs, Endpoints, Protocols & Response Contracts:**
  - **XPrem Manifest URL:** `https://otadeploy.yopips.com/manifest` (default, configurable via `XPREM_MANIFEST_URL`)
  - **XPrem API Base URL:** Derived by stripping `/manifest` from manifest URL → `https://otadeploy.yopips.com`
  - **Manifest Fetch:** `GET` (via `fetch`) to `manifestUrl` with headers: `Accept: multipart/mixed,application/expo+json,application/json`, `Expo-Platform`, `Expo-Runtime-Version`, `Expo-Protocol-Version: 1`, `Expo-API-Version: 1`, `Expo-Updates-Environment: BARE`, `expo-channel-name`, `expo-app-id`, `xprem-branch: ''`. Expects HTTP 200 with JSON manifest or multipart/mixed body containing `{"id":"..."}`.
  - **Launch Asset Fetch:** `GET` (via `fetch`) to `manifest.launchAsset.url` with headers: `Accept-Encoding: zstd, br, gzip`, `Expo-Platform`, `Expo-Runtime-Version`, `Expo-Protocol-Version: 1`, `expo-channel-name`, `expo-app-id`. Expects `ok` status and body > 10KB.
  - **File Upload:** `PUT` (via `fetch`) to `uploadReq.requestUploadUrl` (presigned URL from XPrem API) with `Authorization: Bearer ${token}`, `Content-Type: multipart/form-data; boundary=<random>`, `Content-Length`. Expects HTTP 2xx.
  - **Sentry Source Map Upload:** Delegated to `@sentry/expo-upload-sourcemaps/cli.js` spawned as child process.
  - **Manifest Response Fields:** `id`, `type` (`noUpdateAvailable`), `extra.expoClient.version`, `launchAsset.url`.
  - **Timeouts:** No explicit timeout on fetch calls (relies on Node.js defaults). Upload retry: 4 attempts max, linear backoff at `attempt * 1000ms`.

- **Strengths:**
  1. **Zero external dependencies for core logic** (L39–42): Uses only Node.js built-ins (`fs`, `path`, `crypto`, `child_process`), making CI execution reliable and fast.
  2. **Comprehensive version consistency checks** (L177–206): Cross-validates `VERSION`, `app.json`, and `appDisplayVersion.ts` to prevent shipping mismatched versions — critical for a financial trading app.
  3. **Multi-runtime fingerprint targeting** (L139–172): The `KNOWN_ACTIVE_RUNTIME_VERSIONS` and `REQUIRED_LIVE_STORE_RUNTIMES` maps ensure updates reach all installed app versions, not just the latest build.
  4. **CDN pre-warming verification** (L304–402): Post-deploy verification proves the update is actually live and the CDN cache is warm, catching silent failures.
  5. **Graceful error isolation** (L647): Per-(platform, runtimeVersion) error handling prevents one bad runtime from blocking all other runtimes.
  6. **Safe git handling** (L117–128): `safeGit()` prevents git metadata failures from crashing the publish pipeline.
  7. **Sentry integration** (L549–605): Best-effort Sentry source map upload with proper env detection and non-blocking failure handling.
  8. **Dependency injection** (L309): `fetchImpl` parameter in `prewarmManifestAndBundle` enables unit testing.
  9. **Preflight safety** (L214–218): Blocks publish if `EXPO_PUBLIC_DISABLE_OTA_UPDATES=true` is set, preventing accidental permanent OTA disable.

- **Issues, Bugs & Risks:**
  1. **L52–58 potential variable confusion:** The `parseEnvFile` loop uses `rawLine` (L52) then reassigns to `line` (L53), but L58 references `line.slice(eqIndex + 1)` — this works but is fragile; any refactor could break it.
  2. **L295 regex is fragile:** `/\{"id":"[^"]+"[^\r\n]*/` assumes the manifest JSON starts with `{"id":"` — if field ordering changes or a different JSON structure is used, the regex will fail silently (returns `null`).
  3. **L313–325 no timeout:** The `fetch` calls have no `AbortController` or timeout — a hung server connection will block the entire publish indefinitely.
  4. **L490 random boundary collision risk:** `crypto.randomBytes(12)` produces 24 hex chars — sufficient for randomness, but the boundary string `----XPremFormBoundary<24-hex>` could theoretically match content in the file buffer. This is astronomically unlikely but not formally excluded.
  5. **L500-533 retry uses linear backoff:** `attempt * 1000` means attempts 1→1s, 2→2s, 3→3s — this is simple but doesn't add jitter, which could cause thundering herd if multiple uploads retry simultaneously after a transient server issue.
  6. **L536–547 shared mutable index:** The `runWithConcurrency` pattern uses a shared `index` variable incremented in async workers. While safe in Node.js's single-threaded model (the `await worker()` yields, then the next microtask reads `index`), this pattern is fragile if the worker itself spawns nested async operations that increment `index`.
  7. **L101 hardcoded runtime hash:** `LIVE_APP_STORE_IOS_RUNTIME_VERSION` is hardcoded — if the App Store binary changes (e.g., new build #44), this must be manually updated, risking stale references.
  8. **L80 hardcoded fallback app ID:** `'b83d7191-d5ac-4b58-b850-8979759fe290'` — if this UUID changes, the script silently uses the wrong app ID.
  9. **L380 minimum bundle size of 10KB:** For very small incremental updates, a legitimate bundle could be < 10KB, causing a false verification failure.
  10. **L425-427 `process.exit()` on export failure:** Calling `process.exit()` prevents any cleanup (temp file removal, etc.) and doesn't allow the caller to handle the error gracefully.
  11. **L598 non-null assertion pattern:** `result.status ?? 1` — if `spawnSync` fails to spawn the process entirely, `status` could be `null`, and the fallback `1` masks whether the binary wasn't found vs. exited with error code 1.

- **Recommended Changes & Improvements:**
  1. **Add fetch timeouts:** Wrap `fetch` calls in `prewarmManifestAndBundle` and `uploadFileMultipart` with `AbortController` + `setTimeout` (e.g., 30s for manifest, 60s for uploads) to prevent indefinite hangs.
  2. **Use exponential backoff with jitter for uploads:** Replace `attempt * 1000` with `Math.min(2^attempt * 500 + random(0,500), maxBackoff)` to avoid thundering herd.
  3. **Make runtime version hashes configurable:** Move `KNOWN_ACTIVE_RUNTIME_VERSIONS` and `LIVE_APP_STORE_IOS_RUNTIME_VERSION` to a separate JSON config file (e.g., `runtime-versions.json`) so they can be updated without code changes.
  4. **Improve `extractManifestFromResponseText` regex:** Use a more robust JSON extraction approach, perhaps parsing boundary-delimited parts of multipart/mixed responses structurally rather than regex.
  5. **Add `AbortSignal.timeout()` or equivalent:** Modern Node.js (v17.3+) supports `AbortSignal.timeout()` which is cleaner than manual `setTimeout` + `AbortController`.
  6. **L425-427:** Consider throwing an error instead of `process.exit()` to allow the calling process to handle cleanup, or use `process.exitCode` instead.
  7. **Add bundle checksum/hash verification:** After upload, verify the uploaded file's hash matches what was computed locally to detect silent corruption.
  8. **Document the `publishGroupId` usage:** L643 generates a UUID but its purpose (grouping related platform deploys) should be documented in the script header comment.
  9. **Add `--dry-run` flag:** Allow developers to preview what would be published without actually uploading, useful for CI testing.


---
<!-- chunk:m02-c016 in=3040 out=1568 verified=true -->

## `scripts/xprem-update.js` (Lines 651–829 of 829)
- **Purpose:** This slice represents the final execution phase of the XPrem OTA publishing script. It handles requesting presigned upload URLs from the backend, uploading bundled artifacts concurrently, marking the update as live, verifying the deployment via a prewarmed manifest check, aggregating results into a summary, saving a local rollback snapshot, and enforcing CLI exit codes based on success/failure states.
- **Why We Use It:** This logic acts as the "deployment orchestrator" for the mobile app's OTA updates. It ensures artifacts are not only sent to the server but actively verified to be live (prewarming) before the script exits, preventing silent deployment failures. The inclusion of a rollback snapshot mechanism is critical for rapid incident response (MTTR) in production environments.
- **Line-by-Line & Comment Walkthrough:**
  - **L651–661:** Enters a `try` block for the upload phase. Constructs the URL for the `requestUploadUrl` endpoint, appending `runtimeVersion`, `platform`, `commitHash`, and `publishGroup` as query parameters to identify the target artifact group. Logs the start of the upload request.
  - **L663–673:** Issues an HTTP `POST` request to the constructed URL. The body includes the list of `fileNames` and the `message`. Uses a Bearer token for authorization.
  - **L675–680:** Validates the HTTP response. If not `ok`, it throws an error containing the status code and the raw response text, ensuring configuration errors (e.g., invalid tokens or paths) are caught early.
  - **L682–690:** Parses the response to get the `updateId` and `uploadRequests`. Uses a `runWithConcurrency` utility (defined earlier in the file) to upload files in parallel, bounded by `uploadConcurrency`. This optimizes network usage while preventing socket exhaustion.
  - **L692–704:** Constructs the URL for `markUpdateAsUploaded`. Appends `platform`, `updateId`, and `runtimeVersion`. Sends a `POST` request to promote the uploaded bundle to the live branch on the XPrem server.
  - **L706–722:** Handles the "promotion" response.
    - **L708-712:** Checks for HTTP 406. This status code explicitly indicates the bundle is byte-for-byte identical to the active update; the script marks this as 'identical' (success) rather than an error.
    - **L713-717:** Throws an error for other non-ok statuses, ensuring promotion failures stop the script.
    - **L719-722:** Logs a success message with a checkmark emoji if the update is live.
  - **L724–739:** Invokes `prewarmManifestAndBundle` to verify the live endpoint returns a valid JSON manifest and a valid launch asset.
    - **L726-738:** If verification fails, pushes a 'failed' entry to `deployedSummary` (including the verification reason) and uses `continue` to proceed to the next platform/runtime instead of crashing the whole loop immediately.
  - **L741–748:** If verification passes, pushes the successful result to `deployedSummary`. Conditionally includes `publishGroupId` if the status is 'deployed' (omitted if 'identical').
  - **L749–761:** Catches exceptions during the upload/publish loop. Logs the error and pushes a 'failed' entry to `deployedSummary` with the phase marked as 'publish'.
  - **L762–763:** Ends the iteration over the platforms/runtime versions.
  - **L765–767:** Logs the final summary stringified as JSON for easy parsing by CI systems or developers.
  - **L769–772:** Filters the summary to identify entries with status 'failed' and further filters those that are "required" (live store runtimes).
  - **L774–780:** If any required runtimes failed, logs the specific errors and calls `process.exit(1)`, forcing the CI pipeline to fail.
  - **L782–786:** If only non-required runtimes failed, logs a warning but allows the script to continue.
  - **L788–801:** **Rollback Snapshot:** Attempts to `require` `./xprem-rollback.js` and calls `saveReleaseSnapshot`. This creates a local backup (`.xprem-snapshots`) of the deployed artifacts, enabling instant rollback without re-bundling. Logs the snapshot size and path.
  - **L802–806:** Catches errors related to saving the snapshot. Logs a warning (non-fatal) acknowledging that the live publish succeeded even if the local snapshot failed to save.
  - **L809–820:** Exports constants (e.g., `EXPECTED_PRODUCTION_BRANCH`, `MIN_VALID_BUNDLE_BYTES`) and helper functions for reuse in other scripts (like rollback or verification tools).
  - **L822–828:** Standard Node.js entry point check (`require.main === module`). If run directly, executes `main()` and handles top-level errors by logging and exiting with code 1.

- **Backend URLs, Endpoints, Protocols & Response Contracts:** 
  - **POST `/{serverUrl}/{appId}/requestUploadUrl/{branch}`**: Uses `runtimeVersion`, `platform`, `commitHash`, `publishGroup`. Body: `{fileNames, message}`. Returns `{updateId, uploadRequests}`.
  - **POST `/{serverUrl}/{appId}/markUpdateAsUploaded/{branch}`**: Uses `platform`, `updateId`, `runtimeVersion`. Returns 406 if bundle is identical.
- **Strengths:** 
  - **L788–806:** The implementation of a local rollback snapshot is a significant operational strength, allowing for sub-minute recovery times.
  - **L708–712:** Explicit handling of HTTP 406 (Identical) demonstrates a mature understanding of deployment idempotency.
  - **L688:** Bounded concurrency prevents network congestion during multi-platform uploads.
- **Issues, Bugs & Risks:** 
  - **L749-761:** The `catch` block captures all errors but relies on stringifying `err.message`. While functional, it lacks structured error metadata which could be useful for advanced telemetry.
  - **L790:** The script uses `require` inside the function body to load the rollback module. While this works, moving it to the top-level scope would be more idiomatic Node.js practice.
- **Recommended Changes & Improvements:** 
  - Move the `require('./xprem-rollback.js')` to the top of the file (L819) to avoid runtime lookup overhead and clarify dependencies.
  - Add a checksum verification step immediately after `uploadFileMultipart` within the concurrency loop to ensure data integrity before the `markUpdateAsUploaded` call.
