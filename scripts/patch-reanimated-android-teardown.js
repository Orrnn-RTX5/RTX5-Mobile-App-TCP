/**
 * FILE: scripts/patch-reanimated-android-teardown.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Postinstall patch that makes Reanimated 4.7.1 tear down its Android
 *   native state in the safe order and destroy its retained sensor/keyboard
 *   worklets synchronously, so backgrounding or OTA reload can no longer
 *   crash with SIGSEGV in `facebook::jsi::Value::~Value()` while a
 *   `RetainingSerializable<SerializableWorklet>` is finalized after the UI
 *   runtime is already gone (`RTX5-MOBILE-B`, Android fix companion to the
 *   upstream `react-native-worklets@0.13.3` C++ fix):
 *     1. `NativeProxy.cpp`: `invalidateCpp()` now cleans up sensors and
 *        resets the module proxy BEFORE resetting `uiRuntime_`.
 *     2. `SensorSetter.kt` / `KeyboardWorkletWrapper.kt`: new `@Synchronized
 *        resetNative()` destroys the C++ hybrid object synchronously when
 *        valid, and `@Synchronized safeSensorSetter(...)` / `safeInvoke(...)`
 *        guard the JNI callback with the same lock + `isValid` check, so a
 *        sensor/UI-thread callback can never race a JS-thread teardown.
 *     3. `ReanimatedSensor.kt` / `ReanimatedSensorContainer.kt`: unregistering
 *        a sensor (or all sensors) resets its `SensorSetter` right away, and
 *        `ReanimatedSensorListener.kt` reports through `safeSensorSetter(...)`.
 *     4. `KeyboardAnimationManager.kt`: unsubscribing a keyboard listener
 *        (or all listeners) resets its wrapper right away, and
 *        `notifyAboutKeyboardChange()` reports through `safeInvoke(...)`.
 *     5. `NativeProxy.kt`: `invalidate()` unregisters all sensors and keyboard
 *        listeners BEFORE `invalidateCpp()` tears down the UI runtime.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   - Automatically runs after `npm install` via `package.json` `postinstall`.
 *   - Manually via: node scripts/patch-reanimated-android-teardown.js
 *   - The pure `patch*` functions are imported and fixture-tested by
 *     `src/utils/workletsAndroidCrashFix.test.ts` without touching
 *     `node_modules/`.
 *
 * SAFETY NOTE:
 *   Every patch checks for its `RTX5-MOBILE-B` marker before writing, so
 *   running this script multiple times is safe (idempotent). By default, any
 *   missing file or drifted snippet FAILS LOUDLY (non-zero exit) so a future
 *   Reanimated upgrade cannot silently re-arm the native SIGSEGV crash.
 *   Set `RTX5_ALLOW_REANIMATED_PATCH_SKIP=1` only when intentionally auditing
 *   a Reanimated upgrade.
 */

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');

// Marker present in every patched file so re-runs are no-ops.
const MARKER = 'RTX5-MOBILE-B';

// ---------------------------------------------------------------------------
// Pure source-to-source transforms (exported for fixture tests).
// Each returns the input unchanged when its marker is already present and
// throws when neither the marker nor the exact original snippet is found,
// so unexpected upstream changes fail loudly in tests instead of silently.
// ---------------------------------------------------------------------------

// Reorder `invalidateCpp()` so sensors/proxy are cleaned up BEFORE `uiRuntime_`.
function patchNativeProxyCpp(source) {
  if (source.includes(`${MARKER}: clean up sensors and proxy BEFORE`)) return source;
  const before = `void NativeProxy::invalidateCpp() {
  uiRuntime_.reset();
  // cleanup all animated sensors here, since the next line resets
  // the pointer and it will be too late after it
  reanimatedModuleProxy_->cleanupSensors();
  reanimatedModuleProxy_.reset();
  javaPart_ = nullptr;
}`;
  const after = `void NativeProxy::invalidateCpp() {
  // RTX5-MOBILE-B: clean up sensors and proxy BEFORE resetting uiRuntime_
  // so retained worklets never finalize after UI runtime teardown.
  if (reanimatedModuleProxy_) {
    reanimatedModuleProxy_->cleanupSensors();
    reanimatedModuleProxy_.reset();
  }
  uiRuntime_.reset();
  javaPart_ = nullptr;
}`;
  if (!source.includes(before)) {
    throw new Error('NativeProxy.cpp invalidateCpp() snippet changed; teardown patch could not be applied.');
  }
  return source.replace(before, after);
}

// Add synchronized `resetNative()` + guarded `safeSensorSetter()` to
// `SensorSetter` (holds a HybridData field). Sensor callbacks arrive on the
// Sensor/Main thread while `cancel()`/`unregisterAll` run `resetNative()` on
// the JS/React thread, so both must share one lock: a callback either
// finishes its JNI call before teardown, or sees `isValid == false` after it.
function patchSensorSetter(source) {
  // Fully patched by this version: `@Synchronized resetNative()` plus the
  // guarded callback. Running again must be a no-op.
  if (source.includes('fun safeSensorSetter(')) return source;
  const before = `    external fun sensorSetter(
        value: FloatArray,
        orientationDegrees: Int,
    )
}`;
  const patchedTail = `    // RTX5-MOBILE-B: synchronously destroy the C++ SensorSetter (and its
    // retained UI-runtime worklet) instead of waiting for GC finalization.
    // @Synchronized: mutually exclusive with safeSensorSetter() below, so a
    // sensor-thread callback can never invoke JNI while this resets it.
    @Synchronized fun resetNative() {
        if (mHybridData.isValid) {
            mHybridData.resetNative()
        }
    }

    // RTX5-MOBILE-B: thread-safe entry point for ReanimatedSensorListener.
    // @Synchronized + the isValid check (under the same lock resetNative()
    // resets under) closes the check-then-call race during teardown.
    @Synchronized fun safeSensorSetter(value: FloatArray, orientationDegrees: Int) {
        if (mHybridData.isValid) {
            sensorSetter(value, orientationDegrees)
        }
    }
}`;
  const after = `    external fun sensorSetter(
        value: FloatArray,
        orientationDegrees: Int,
    )

${patchedTail}`;
  if (source.includes(before)) {
    return source.replace(before, after);
  }
  // Upgrade path: a file already patched by the pre-thread-safety version has
  // an unsynchronized `resetNative()` and no `safeSensorSetter()` yet, so the
  // pristine `before` snippet is gone. Swap that old tail for the new one
  // instead of silently leaving the race in place until a reinstall.
  const previousTail = `    // RTX5-MOBILE-B: synchronously destroy the C++ SensorSetter (and its
    // retained UI-runtime worklet) instead of waiting for GC finalization.
    fun resetNative() {
        if (mHybridData.isValid) {
            mHybridData.resetNative()
        }
    }
}`;
  if (source.includes(previousTail)) {
    return source.replace(previousTail, patchedTail);
  }
  throw new Error('SensorSetter.kt snippet changed; resetNative patch could not be applied.');
}

// Add synchronized `resetNative()` + guarded `safeInvoke()` to
// `KeyboardWorkletWrapper` (holds HybridData). Keyboard callbacks arrive on
// the Main/UI thread while unsubscribe runs `resetNative()` on the JS/React
// thread, so both must share one lock (same race as `SensorSetter` above).
function patchKeyboardWorkletWrapper(source) {
  // Fully patched by this version: `@Synchronized resetNative()` plus the
  // guarded callback. Running again must be a no-op.
  if (source.includes('fun safeInvoke(')) return source;
  const before = `    external fun invoke(
        keyboardState: Int,
        height: Int,
    )
}`;
  const patchedTail = `    // RTX5-MOBILE-B: synchronously destroy the C++ keyboard worklet wrapper
    // instead of waiting for GC finalization after runtime teardown.
    // @Synchronized: mutually exclusive with safeInvoke() below, so a
    // UI-thread keyboard callback can never invoke JNI while this resets it.
    @Synchronized fun resetNative() {
        if (mHybridData.isValid) {
            mHybridData.resetNative()
        }
    }

    // RTX5-MOBILE-B: thread-safe entry point for KeyboardAnimationManager.
    // @Synchronized + the isValid check (under the same lock resetNative()
    // resets under) closes the check-then-call race during teardown.
    @Synchronized fun safeInvoke(keyboardState: Int, height: Int) {
        if (mHybridData.isValid) {
            invoke(keyboardState, height)
        }
    }
}`;
  const after = `    external fun invoke(
        keyboardState: Int,
        height: Int,
    )

${patchedTail}`;
  if (source.includes(before)) {
    return source.replace(before, after);
  }
  // Upgrade path (see patchSensorSetter): swap the previous version's
  // unsynchronized tail for the synchronized one on already-patched files.
  const previousTail = `    // RTX5-MOBILE-B: synchronously destroy the C++ keyboard worklet wrapper
    // instead of waiting for GC finalization after runtime teardown.
    fun resetNative() {
        if (mHybridData.isValid) {
            mHybridData.resetNative()
        }
    }
}`;
  if (source.includes(previousTail)) {
    return source.replace(previousTail, patchedTail);
  }
  throw new Error('KeyboardWorkletWrapper.kt snippet changed; resetNative patch could not be applied.');
}

// Route sensor events through the synchronized `safeSensorSetter()` so a
// Sensor-thread callback can never race `resetNative()` during teardown.
function patchReanimatedSensorListener(source) {
  if (source.includes('setter.safeSensorSetter(data, orientationDegrees)')) return source;
  const before = '        setter.sensorSetter(data, orientationDegrees)';
  const after = `        // RTX5-MOBILE-B: synchronized + isValid-guarded, so this sensor-thread
        // callback can never invoke JNI on an already-reset HybridData.
        setter.safeSensorSetter(data, orientationDegrees)`;
  if (!source.includes(before)) {
    throw new Error('ReanimatedSensorListener.kt snippet changed; safeSensorSetter patch could not be applied.');
  }
  return source.replace(before, after);
}

// Keep the setter on `ReanimatedSensor` and reset it synchronously on cancel.
function patchReanimatedSensor(source) {
  if (source.includes('setter.resetNative()')) return source;
  let next = source;
  const beforeCtor = `    interval: Int,
    setter: SensorSetter,`;
  const afterCtor = `    interval: Int,
    private val setter: SensorSetter,`;
  if (!next.includes(beforeCtor)) {
    throw new Error('ReanimatedSensor.kt constructor snippet changed; setter patch could not be applied.');
  }
  next = next.replace(beforeCtor, afterCtor);
  const beforeCancel = `    fun cancel() {
        sensorManager.unregisterListener(listener, sensor)
    }`;
  const afterCancel = `    fun cancel() {
        sensorManager.unregisterListener(listener, sensor)
        // RTX5-MOBILE-B: destroy the retained SensorSetter worklet now,
        // while the UI runtime it references is still alive.
        setter.resetNative()
    }`;
  if (!next.includes(beforeCancel)) {
    throw new Error('ReanimatedSensor.kt cancel() snippet changed; resetNative patch could not be applied.');
  }
  return next.replace(beforeCancel, afterCancel);
}

// Add `unregisterAll()` to the sensor container (cancels + resets every sensor).
function patchReanimatedSensorContainer(source) {
  if (source.includes('fun unregisterAll()')) return source;
  const before = `    fun unregisterSensor(sensorId: Int) {
        val sensor = sensors[sensorId]
        if (sensor != null) {
            sensor.cancel()
            sensors.remove(sensorId)
        } else {
            Log.e("Reanimated", "Tried to unregister nonexistent sensor")
        }
    }
}`;
  const after = `    fun unregisterSensor(sensorId: Int) {
        val sensor = sensors[sensorId]
        if (sensor != null) {
            sensor.cancel()
            sensors.remove(sensorId)
        } else {
            Log.e("Reanimated", "Tried to unregister nonexistent sensor")
        }
    }

    // RTX5-MOBILE-B: cancel every sensor (destroying each retained
    // SensorSetter synchronously) so none outlives NativeProxy.invalidate().
    fun unregisterAll() {
        val allSensors = sensors.values.toList()
        sensors.clear()
        for (sensor in allSensors) {
            sensor.cancel()
        }
    }
}`;
  if (!source.includes(before)) {
    throw new Error('ReanimatedSensorContainer.kt snippet changed; unregisterAll patch could not be applied.');
  }
  return source.replace(before, after);
}

// Reset the wrapper on unsubscribe, add `unsubscribeAll()` for invalidate,
// and route `notifyAboutKeyboardChange()` through the synchronized
// `safeInvoke()` so a Main/UI-thread callback can never race `resetNative()`
// running on the JS/React thread during teardown.
function patchKeyboardAnimationManager(source) {
  const hasUnsubscribeAll = source.includes('fun unsubscribeAll()');
  const hasSafeInvokeCall = source.includes(
    'listener.safeInvoke(mKeyboard.getState().asInt(), mKeyboard.getHeight())',
  );
  // Fully patched by this version. Running again must be a no-op.
  if (hasUnsubscribeAll && hasSafeInvokeCall) return source;
  let next = source;
  if (!hasUnsubscribeAll) {
    const before = `    fun unsubscribeFromKeyboardUpdates(listenerId: Int) {
        mListeners.remove(listenerId)
        if (mListeners.isEmpty()) {
            mWindowsInsetsManager.stopObservingChanges()
        }
    }`;
    const after = `    fun unsubscribeFromKeyboardUpdates(listenerId: Int) {
        val removedListener = mListeners.remove(listenerId)
        // RTX5-MOBILE-B: destroy the retained keyboard worklet synchronously
        // instead of leaving its C++ finalizer to GC after runtime teardown.
        removedListener?.resetNative()
        if (mListeners.isEmpty()) {
            mWindowsInsetsManager.stopObservingChanges()
        }
    }

    // RTX5-MOBILE-B: unsubscribe every keyboard listener (destroying each
    // retained wrapper synchronously) during NativeProxy.invalidate().
    fun unsubscribeAll() {
        val allListeners = mListeners.values.toList()
        mListeners.clear()
        for (listener in allListeners) {
            listener.resetNative()
        }
        if (allListeners.isNotEmpty()) {
            mWindowsInsetsManager.stopObservingChanges()
        }
    }`;
    if (!next.includes(before)) {
      throw new Error('KeyboardAnimationManager.kt snippet changed; unsubscribeAll patch could not be applied.');
    }
    next = next.replace(before, after);
  }
  if (!hasSafeInvokeCall) {
    const beforeNotify = `    fun notifyAboutKeyboardChange() {
        for (listener in mListeners.values) {
            listener.invoke(mKeyboard.getState().asInt(), mKeyboard.getHeight())
        }
    }`;
    const afterNotify = `    fun notifyAboutKeyboardChange() {
        for (listener in mListeners.values) {
            // RTX5-MOBILE-B: synchronized + isValid-guarded, so this UI-thread
            // callback can never invoke JNI on an already-reset HybridData
            // while unsubscribe/resetNative runs on the JS/React thread.
            listener.safeInvoke(mKeyboard.getState().asInt(), mKeyboard.getHeight())
        }
    }`;
    if (!next.includes(beforeNotify)) {
      throw new Error('KeyboardAnimationManager.kt notifyAboutKeyboardChange() snippet changed; safeInvoke patch could not be applied.');
    }
    next = next.replace(beforeNotify, afterNotify);
  }
  return next;
}

// Unregister all sensors/keyboard listeners in `invalidate()` before C++ teardown.
function patchNativeProxyKt(source) {
  if (source.includes('reanimatedSensorContainer.unregisterAll()')) return source;
  const before = `        pseudoSelectorManager.invalidate()
        cssPlatformTransitionsManager.invalidate()
        mNativeStateLock.write {`;
  const after = `        pseudoSelectorManager.invalidate()
        cssPlatformTransitionsManager.invalidate()
        // RTX5-MOBILE-B: destroy retained sensor/keyboard worklets BEFORE
        // invalidateCpp() tears down the UI runtime they reference.
        reanimatedSensorContainer.unregisterAll()
        keyboardAnimationManager.unsubscribeAll()
        mNativeStateLock.write {`;
  if (!source.includes(before)) {
    throw new Error('NativeProxy.kt invalidate() snippet changed; teardown patch could not be applied.');
  }
  return source.replace(before, after);
}

// ---------------------------------------------------------------------------
// File runner (only when executed directly, never on import by tests).
// ---------------------------------------------------------------------------

const ALLOW_SKIP_VALUES = new Set(['1', 'true', 'yes']);

function isSkipModeEnabled(env = process.env) {
  return ALLOW_SKIP_VALUES.has(
    String(env.RTX5_ALLOW_REANIMATED_PATCH_SKIP ?? '').trim().toLowerCase(),
  );
}

// Reads one target file, applies its transform, writes only on a real diff,
// and logs a clear line per file. Fails loudly in non-skip mode when a target
// file is missing or its expected snippet drifted so RTX5-MOBILE-B cannot
// silently regress after a Reanimated upgrade.
function patchFileOnce(absolutePath, label, transform, options = {}) {
  const allowSkip = Boolean(options.allowSkip);
  if (!fs.existsSync(absolutePath)) {
    const message = `Reanimated teardown patch failed (missing file): ${label} (${absolutePath})`;
    if (allowSkip) {
      console.warn(`[postinstall] ${message} — skipped via RTX5_ALLOW_REANIMATED_PATCH_SKIP.`);
      return { ok: true, skipped: true };
    }
    console.error(`[postinstall] ERROR: ${message}`);
    return { ok: false, error: message };
  }
  const source = fs.readFileSync(absolutePath, 'utf8');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const normalizedSource = source.replace(/\r\n/g, '\n');
  let patched;
  try {
    patched = transform(normalizedSource);
  } catch (error) {
    const message = `Reanimated teardown patch failed for ${label}: ${error.message}`;
    if (allowSkip) {
      console.warn(`[postinstall] ${message} — skipped via RTX5_ALLOW_REANIMATED_PATCH_SKIP.`);
      return { ok: true, skipped: true };
    }
    console.error(`[postinstall] ERROR: ${message}`);
    return { ok: false, error: message };
  }
  if (patched === normalizedSource) {
    console.log(`[postinstall] Reanimated teardown patch already applied: ${label}`);
    return { ok: true, changed: false };
  }
  fs.writeFileSync(absolutePath, eol === '\r\n' ? patched.replace(/\n/g, '\r\n') : patched);
  console.log(`[postinstall] Patched Reanimated Android teardown (${label}) for RTX5-MOBILE-B.`);
  return { ok: true, changed: true };
}

// Resolve the installed Reanimated package root and patch all eight targets.
function runMain() {
  const allowSkip = isSkipModeEnabled();
  let reanimatedRoot;
  try {
    reanimatedRoot = path.dirname(
      require.resolve('react-native-reanimated/package.json', { paths: [projectRoot] }),
    );
  } catch {
    reanimatedRoot = path.join(projectRoot, 'node_modules', 'react-native-reanimated');
  }
  const androidMain = path.join(reanimatedRoot, 'android', 'src', 'main');
  const targets = [
    [
      path.join(androidMain, 'cpp', 'reanimated', 'android', 'NativeProxy.cpp'),
      'NativeProxy.cpp invalidateCpp order',
      patchNativeProxyCpp,
    ],
    [
      path.join(androidMain, 'java', 'com', 'swmansion', 'reanimated', 'NativeProxy.kt'),
      'NativeProxy.kt invalidate cleanup',
      patchNativeProxyKt,
    ],
    [
      path.join(androidMain, 'java', 'com', 'swmansion', 'reanimated', 'nativeProxy', 'SensorSetter.kt'),
      'SensorSetter resetNative',
      patchSensorSetter,
    ],
    [
      path.join(androidMain, 'java', 'com', 'swmansion', 'reanimated', 'keyboard', 'KeyboardWorkletWrapper.kt'),
      'KeyboardWorkletWrapper resetNative',
      patchKeyboardWorkletWrapper,
    ],
    [
      path.join(androidMain, 'java', 'com', 'swmansion', 'reanimated', 'sensor', 'ReanimatedSensor.kt'),
      'ReanimatedSensor cancel resetNative',
      patchReanimatedSensor,
    ],
    [
      path.join(androidMain, 'java', 'com', 'swmansion', 'reanimated', 'sensor', 'ReanimatedSensorContainer.kt'),
      'ReanimatedSensorContainer unregisterAll',
      patchReanimatedSensorContainer,
    ],
    [
      path.join(androidMain, 'java', 'com', 'swmansion', 'reanimated', 'sensor', 'ReanimatedSensorListener.kt'),
      'ReanimatedSensorListener safeSensorSetter',
      patchReanimatedSensorListener,
    ],
    [
      path.join(androidMain, 'java', 'com', 'swmansion', 'reanimated', 'keyboard', 'KeyboardAnimationManager.kt'),
      'KeyboardAnimationManager unsubscribeAll',
      patchKeyboardAnimationManager,
    ],
  ];

  const failures = [];
  for (const [targetPath, label, transform] of targets) {
    const result = patchFileOnce(targetPath, label, transform, { allowSkip });
    if (!result.ok) {
      failures.push(result.error);
    }
  }

  if (failures.length > 0) {
    console.error(
      `[postinstall] FATAL: ${failures.length} Reanimated Android teardown patch target(s) failed to match. ` +
      'Refusing to succeed silently because missing RTX5-MOBILE-B patches re-arm native SIGSEGV crashes. ' +
      'Update scripts/patch-reanimated-android-teardown.js for the installed react-native-reanimated version ' +
      '(or set RTX5_ALLOW_REANIMATED_PATCH_SKIP=1 temporarily while auditing an upgrade).',
    );
    process.exit(1);
  }
}

if (require.main === module) {
  runMain();
}

module.exports = {
  patchNativeProxyCpp,
  patchSensorSetter,
  patchKeyboardWorkletWrapper,
  patchReanimatedSensor,
  patchReanimatedSensorContainer,
  patchReanimatedSensorListener,
  patchKeyboardAnimationManager,
  patchNativeProxyKt,
  patchFileOnce,
  isSkipModeEnabled,
};
