// =============================================================================
// FILE: src/utils/workletsAndroidCrashFix.test.ts
//
// WHAT THIS FILE TESTS (in simple words):
//   Regression tests for the Android SIGSEGV crash `RTX5-MOBILE-B` in
//   `facebook::jsi::Value::~Value()` while worklets were finalized after the
//   UI runtime was torn down on background / OTA reload:
//     1. `package.json` pins the fixed worklets build and runs the Reanimated
//        Android teardown postinstall patch.
//     2. The teardown patch transforms exact Reanimated 4.7.1 snippets into
//        the safe order, and running it twice changes nothing (idempotent).
//        Sensor/keyboard JNI callbacks are `@Synchronized` + `isValid`-guarded
//        (`safeSensorSetter` / `safeInvoke`) against the teardown reset.
//        It also dry-runs against the real installed files without writing.
//     3. The shake-sensor loader returns the unavailable sensor when
//        `expo-sensors` is linked but `isAvailableAsync()` rejects, instead
//        of falling back to the Reanimated shake sensor on that binary.
//     4. The OTA reload path waits for the foreground before reloading, so
//        `Updates.reloadAsync()` can never run while backgrounded.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  patchNativeProxyCpp,
  patchViewStylesRepositoryHeader,
  patchViewStylesRepositoryCpp,
  patchReanimatedModuleProxyCpp,
  patchSensorSetter,
  patchKeyboardWorkletWrapper,
  patchReanimatedSensor,
  patchReanimatedSensorContainer,
  patchReanimatedSensorListener,
  patchKeyboardAnimationManager,
  patchNativeProxyKt,
} = require('../../scripts/patch-reanimated-android-teardown.js') as {
  patchNativeProxyCpp: (source: string) => string;
  patchViewStylesRepositoryHeader: (source: string) => string;
  patchViewStylesRepositoryCpp: (source: string) => string;
  patchReanimatedModuleProxyCpp: (source: string) => string;
  patchSensorSetter: (source: string) => string;
  patchKeyboardWorkletWrapper: (source: string) => string;
  patchReanimatedSensor: (source: string) => string;
  patchReanimatedSensorContainer: (source: string) => string;
  patchReanimatedSensorListener: (source: string) => string;
  patchKeyboardAnimationManager: (source: string) => string;
  patchNativeProxyKt: (source: string) => string;
};

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n');

// Exact `invalidateCpp()` body shipped in react-native-reanimated@4.7.1.
const nativeProxyCppBefore = `void NativeProxy::invalidateCpp() {
  uiRuntime_.reset();
  // cleanup all animated sensors here, since the next line resets
  // the pointer and it will be too late after it
  reanimatedModuleProxy_->cleanupSensors();
  reanimatedModuleProxy_.reset();
  javaPart_ = nullptr;
}`;

test('package.json pins worklets 0.13.3 and chains the Reanimated teardown postinstall patch', () => {
  const pkg = JSON.parse(readSource('package.json')) as {
    dependencies: Record<string, string>;
    scripts: Record<string, string>;
  };

  // 0.13.3 carries the upstream SlotState/RuntimeIdentity C++ fix and stays
  // peer/OTA compatible with reanimated 4.7.1 on RN 0.88.1.
  assert.equal(pkg.dependencies['react-native-worklets'], '0.13.3');
  assert.equal(pkg.dependencies['react-native-reanimated'], '4.7.1');
  assert.match(pkg.scripts.postinstall, /node scripts\/patch-reanimated-android-teardown\.js/);
  assert.ok(existsSync(resolve(process.cwd(), 'scripts/patch-reanimated-android-teardown.js')));
});

test('NativeProxy.cpp patch cleans sensors before resetting the UI runtime and is idempotent', () => {
  const patched = patchNativeProxyCpp(nativeProxyCppBefore);

  assert.match(patched, /RTX5-MOBILE-B: clean up sensors and proxy BEFORE resetting uiRuntime_/);
  assert.match(patched, /if \(reanimatedModuleProxy_\) \{/);
  assert.ok(
    patched.indexOf('reanimatedModuleProxy_->cleanupSensors();') <
      patched.indexOf('uiRuntime_.reset();'),
    'cleanupSensors must run before uiRuntime_.reset()',
  );
  assert.ok(
    patched.indexOf('reanimatedModuleProxy_.reset();') < patched.indexOf('uiRuntime_.reset();'),
    'proxy reset must run before uiRuntime_.reset()',
  );
  assert.equal(patchNativeProxyCpp(patched), patched, 'second run must be a no-op');
});

test('ViewStylesRepository clearAllLastMountedRoots patches declare, define, and call the teardown clear, and are idempotent', () => {
  const headerBefore = `  void setLastMountedRoot(const RootShadowNode::Shared &rootShadowNode);
  void removeSurface(SurfaceId surfaceId);`;
  const headerPatched = patchViewStylesRepositoryHeader(headerBefore);
  assert.match(headerPatched, /void clearAllLastMountedRoots\(\);/);
  assert.match(headerPatched, /RTX5-MOBILE-B: drop every pinned last-mounted root during teardown/);
  assert.ok(
    headerPatched.indexOf('void removeSurface(SurfaceId surfaceId);') <
      headerPatched.indexOf('void clearAllLastMountedRoots();'),
    'clearAllLastMountedRoots declaration must follow removeSurface in the public API',
  );
  assert.equal(patchViewStylesRepositoryHeader(headerPatched), headerPatched, 'second run must be a no-op');

  const cppBefore = `void ViewStylesRepository::removeSurface(const SurfaceId surfaceId) {
  lastMountedRootBySurface_.erase(surfaceId);
}`;
  const cppPatched = patchViewStylesRepositoryCpp(cppBefore);
  assert.match(cppPatched, /void ViewStylesRepository::clearAllLastMountedRoots\(\) \{\s*lastMountedRootBySurface_\.clear\(\);\s*\}/);
  assert.match(cppPatched, /RTX5-MOBILE-B: release every pinned root now/);
  assert.equal(patchViewStylesRepositoryCpp(cppPatched), cppPatched, 'second run must be a no-op');

  const proxyBefore = `void ReanimatedModuleProxy::cleanupSensors() {
  animatedSensorModule_.unregisterAllSensors();
}`;
  const proxyPatched = patchReanimatedModuleProxyCpp(proxyBefore);
  assert.match(proxyPatched, /if \(viewStylesRepository_\) \{/);
  assert.match(proxyPatched, /auto lock = updatesRegistryManager_->lock\(\);/);
  assert.match(proxyPatched, /viewStylesRepository_->clearAllLastMountedRoots\(\);/);
  assert.match(proxyPatched, /RTX5-MOBILE-B: release the pinned last-mounted shadow roots BEFORE/);
  assert.ok(
    proxyPatched.indexOf('animatedSensorModule_.unregisterAllSensors();') <
      proxyPatched.indexOf('viewStylesRepository_->clearAllLastMountedRoots();'),
    'sensor cleanup must keep running before the root clear',
  );
  assert.equal(patchReanimatedModuleProxyCpp(proxyPatched), proxyPatched, 'second run must be a no-op');
});

test('Kotlin sensor/keyboard patches reset hybrid data synchronously, guard callbacks with @Synchronized, and are idempotent', () => {
  const sensorSetterBefore = `    external fun sensorSetter(
        value: FloatArray,
        orientationDegrees: Int,
    )
}`;
  const sensorSetterPatched = patchSensorSetter(sensorSetterBefore);
  assert.match(sensorSetterPatched, /@Synchronized fun resetNative\(\) \{/);
  assert.match(sensorSetterPatched, /if \(mHybridData\.isValid\) \{/);
  assert.match(sensorSetterPatched, /mHybridData\.resetNative\(\)/);
  // Thread-safety: the sensor-thread callback must go through the guarded
  // entry point so it can never invoke JNI while resetNative() runs on the
  // JS/React thread (same @Synchronized lock + isValid check).
  assert.match(
    sensorSetterPatched,
    /@Synchronized fun safeSensorSetter\(value: FloatArray, orientationDegrees: Int\) \{[\s\S]*?if \(mHybridData\.isValid\) \{[\s\S]*?sensorSetter\(value, orientationDegrees\)/,
  );
  assert.equal(patchSensorSetter(sensorSetterPatched), sensorSetterPatched);

  // A file patched by the previous (unsynchronized) version must be upgraded
  // in place, not skipped as "already patched".
  const sensorSetterPreviousPatched = `    external fun sensorSetter(
        value: FloatArray,
        orientationDegrees: Int,
    )

    // RTX5-MOBILE-B: synchronously destroy the C++ SensorSetter (and its
    // retained UI-runtime worklet) instead of waiting for GC finalization.
    fun resetNative() {
        if (mHybridData.isValid) {
            mHybridData.resetNative()
        }
    }
}`;
  const sensorSetterMigrated = patchSensorSetter(sensorSetterPreviousPatched);
  assert.match(sensorSetterMigrated, /@Synchronized fun resetNative\(\) \{/);
  assert.match(sensorSetterMigrated, /@Synchronized fun safeSensorSetter\(value: FloatArray, orientationDegrees: Int\) \{/);
  assert.equal(patchSensorSetter(sensorSetterMigrated), sensorSetterMigrated);

  const keyboardWrapperBefore = `    external fun invoke(
        keyboardState: Int,
        height: Int,
    )
}`;
  const keyboardWrapperPatched = patchKeyboardWorkletWrapper(keyboardWrapperBefore);
  assert.match(keyboardWrapperPatched, /@Synchronized fun resetNative\(\) \{/);
  assert.match(keyboardWrapperPatched, /mHybridData\.resetNative\(\)/);
  // Thread-safety: the UI-thread keyboard callback must be guarded by the
  // same @Synchronized lock + isValid check as resetNative().
  assert.match(
    keyboardWrapperPatched,
    /@Synchronized fun safeInvoke\(keyboardState: Int, height: Int\) \{[\s\S]*?if \(mHybridData\.isValid\) \{[\s\S]*?invoke\(keyboardState, height\)/,
  );
  assert.equal(patchKeyboardWorkletWrapper(keyboardWrapperPatched), keyboardWrapperPatched);

  const keyboardWrapperPreviousPatched = `    external fun invoke(
        keyboardState: Int,
        height: Int,
    )

    // RTX5-MOBILE-B: synchronously destroy the C++ keyboard worklet wrapper
    // instead of waiting for GC finalization after runtime teardown.
    fun resetNative() {
        if (mHybridData.isValid) {
            mHybridData.resetNative()
        }
    }
}`;
  const keyboardWrapperMigrated = patchKeyboardWorkletWrapper(keyboardWrapperPreviousPatched);
  assert.match(keyboardWrapperMigrated, /@Synchronized fun resetNative\(\) \{/);
  assert.match(keyboardWrapperMigrated, /@Synchronized fun safeInvoke\(keyboardState: Int, height: Int\) \{/);
  assert.equal(patchKeyboardWorkletWrapper(keyboardWrapperMigrated), keyboardWrapperMigrated);

  const sensorListenerBefore = '        setter.sensorSetter(data, orientationDegrees)';
  const sensorListenerPatched = patchReanimatedSensorListener(sensorListenerBefore);
  assert.match(sensorListenerPatched, /setter\.safeSensorSetter\(data, orientationDegrees\)/);
  assert.doesNotMatch(sensorListenerPatched, /setter\.sensorSetter\(data, orientationDegrees\)/);
  assert.equal(patchReanimatedSensorListener(sensorListenerPatched), sensorListenerPatched);

  const sensorBefore = `    interval: Int,
    setter: SensorSetter,`;
  const sensorCancelBefore = `    fun cancel() {
        sensorManager.unregisterListener(listener, sensor)
    }`;
  const sensorPatched = patchReanimatedSensor(`${sensorBefore}\n${sensorCancelBefore}`);
  assert.match(sensorPatched, /private val setter: SensorSetter,/);
  assert.match(sensorPatched, /setter\.resetNative\(\)/);
  assert.equal(patchReanimatedSensor(sensorPatched), sensorPatched);

  const containerBefore = `    fun unregisterSensor(sensorId: Int) {
        val sensor = sensors[sensorId]
        if (sensor != null) {
            sensor.cancel()
            sensors.remove(sensorId)
        } else {
            Log.e("Reanimated", "Tried to unregister nonexistent sensor")
        }
    }
}`;
  const containerPatched = patchReanimatedSensorContainer(containerBefore);
  assert.match(containerPatched, /fun unregisterAll\(\) \{/);
  assert.match(containerPatched, /sensors\.clear\(\)/);
  assert.equal(patchReanimatedSensorContainer(containerPatched), containerPatched);

  // Init-failure leak: when sensor.initialize() returns false the sensor is
  // never added to the sensors map, so unregisterAll()/cancel() can never
  // reach its SensorSetter. Pristine -> both sub-patches in one run.
  const registerSensorBefore = `    fun registerSensor(
        sensorType: ReanimatedSensorType,
        interval: Int,
        setter: SensorSetter,
    ): Int {
        val sensor = ReanimatedSensor(reactContext, sensorType, interval, setter)
        var sensorId = -1
        if (sensor.initialize()) {
            sensorId = nextSensorId
            nextSensorId++
            sensors[sensorId] = sensor
        }
        return sensorId
    }`;
  const containerPristine = `${registerSensorBefore}\n\n${containerBefore}`;
  const containerFullyPatched = patchReanimatedSensorContainer(containerPristine);
  assert.match(
    containerFullyPatched,
    /\} else \{[\s\S]*?setter\.resetNative\(\)[\s\S]*?\}\s*return sensorId/,
    'failed initialize() must reset the setter synchronously before returning -1',
  );
  assert.match(containerFullyPatched, /fun unregisterAll\(\) \{/);
  assert.equal(patchReanimatedSensorContainer(containerFullyPatched), containerFullyPatched);

  // Prior-patched file (unregisterAll present, registerSensor untouched) must
  // be upgraded in place, not skipped as "already patched", and must not gain
  // a second unregisterAll().
  const containerPriorPatched = `${registerSensorBefore}\n\n${containerPatched}`;
  const containerUpgraded = patchReanimatedSensorContainer(containerPriorPatched);
  assert.match(containerUpgraded, /setter\.resetNative\(\)/);
  assert.match(containerUpgraded, /fun unregisterAll\(\) \{/);
  assert.equal(containerUpgraded.match(/fun unregisterAll\(\)/g)?.length, 1);
  assert.equal(patchReanimatedSensorContainer(containerUpgraded), containerUpgraded);

  const keyboardManagerBefore = `    fun unsubscribeFromKeyboardUpdates(listenerId: Int) {
        mListeners.remove(listenerId)
        if (mListeners.isEmpty()) {
            mWindowsInsetsManager.stopObservingChanges()
        }
    }

    fun notifyAboutKeyboardChange() {
        for (listener in mListeners.values) {
            listener.invoke(mKeyboard.getState().asInt(), mKeyboard.getHeight())
        }
    }`;
  const keyboardManagerPatched = patchKeyboardAnimationManager(keyboardManagerBefore);
  assert.match(keyboardManagerPatched, /removedListener\?\.resetNative\(\)/);
  assert.match(keyboardManagerPatched, /fun unsubscribeAll\(\) \{/);
  // Thread-safety: notifyAboutKeyboardChange (Main/UI thread) must call the
  // @Synchronized safeInvoke(), never the raw JNI invoke(), so it cannot race
  // resetNative() during teardown on the JS/React thread.
  assert.match(
    keyboardManagerPatched,
    /listener\.safeInvoke\(mKeyboard\.getState\(\)\.asInt\(\), mKeyboard\.getHeight\(\)\)/,
  );
  assert.doesNotMatch(keyboardManagerPatched, /listener\.invoke\(mKeyboard/);
  assert.equal(patchKeyboardAnimationManager(keyboardManagerPatched), keyboardManagerPatched);

  const nativeProxyKtBefore = `        pseudoSelectorManager.invalidate()
        cssPlatformTransitionsManager.invalidate()
        mNativeStateLock.write {`;
  const nativeProxyKtPatched = patchNativeProxyKt(nativeProxyKtBefore);
  assert.match(nativeProxyKtPatched, /reanimatedSensorContainer\.unregisterAll\(\)/);
  assert.match(nativeProxyKtPatched, /keyboardAnimationManager\.unsubscribeAll\(\)/);
  assert.ok(
    nativeProxyKtPatched.indexOf('reanimatedSensorContainer.unregisterAll()') <
      nativeProxyKtPatched.indexOf('mNativeStateLock.write {'),
    'sensor/keyboard cleanup must run before invalidateCpp() under the write lock',
  );
  assert.equal(patchNativeProxyKt(nativeProxyKtPatched), nativeProxyKtPatched);
});

test('teardown patch transforms throw on unexpected upstream snippets instead of guessing', () => {
  assert.throws(() => patchNativeProxyCpp('void NativeProxy::invalidateCpp() {}'), /invalidateCpp\(\) snippet changed/);
  assert.throws(() => patchViewStylesRepositoryHeader('class ViewStylesRepository {};'), /ViewStylesRepository\.h snippet changed/);
  assert.throws(() => patchViewStylesRepositoryCpp('class ViewStylesRepository {};'), /ViewStylesRepository\.cpp snippet changed/);
  assert.throws(() => patchReanimatedModuleProxyCpp('void ReanimatedModuleProxy::cleanupSensors() {}'), /cleanupSensors\(\) snippet changed/);
  assert.throws(() => patchSensorSetter('class SensorSetter {}'), /SensorSetter\.kt snippet changed/);
  assert.throws(() => patchKeyboardWorkletWrapper('class KeyboardWorkletWrapper {}'), /KeyboardWorkletWrapper\.kt snippet changed/);
  assert.throws(() => patchReanimatedSensorListener('class ReanimatedSensorListener {}'), /ReanimatedSensorListener\.kt snippet changed/);
  assert.throws(() => patchKeyboardAnimationManager('class KeyboardAnimationManager {}'), /KeyboardAnimationManager\.kt snippet changed/);
  assert.throws(() => patchNativeProxyKt('fun invalidate() {}'), /NativeProxy\.kt invalidate\(\) snippet changed/);
  assert.throws(
    () =>
      patchReanimatedSensorContainer(
        '    fun registerSensor(sensorType: ReanimatedSensorType): Int {\n        return -1\n    }',
      ),
    /registerSensor\(\) snippet changed/,
  );
});

test('teardown patch dry-runs against the installed Reanimated 4.7.1 files without mutating them', () => {
  const androidMain = resolve(
    process.cwd(),
    'node_modules/react-native-reanimated/android/src/main',
  );
  const targets: Array<{ label: string; path: string; patch: (s: string) => string; mustMatch: RegExp }> = [
    {
      label: 'NativeProxy.cpp',
      path: join(androidMain, 'cpp/reanimated/android/NativeProxy.cpp'),
      patch: patchNativeProxyCpp,
      mustMatch: /RTX5-MOBILE-B: clean up sensors and proxy BEFORE/,
    },
    {
      label: 'SensorSetter.kt',
      path: join(androidMain, 'java/com/swmansion/reanimated/nativeProxy/SensorSetter.kt'),
      patch: patchSensorSetter,
      mustMatch: /@Synchronized fun safeSensorSetter\(value: FloatArray, orientationDegrees: Int\)/,
    },
    {
      label: 'KeyboardWorkletWrapper.kt',
      path: join(androidMain, 'java/com/swmansion/reanimated/keyboard/KeyboardWorkletWrapper.kt'),
      patch: patchKeyboardWorkletWrapper,
      mustMatch: /@Synchronized fun safeInvoke\(keyboardState: Int, height: Int\)/,
    },
    {
      label: 'ReanimatedSensor.kt',
      path: join(androidMain, 'java/com/swmansion/reanimated/sensor/ReanimatedSensor.kt'),
      patch: patchReanimatedSensor,
      mustMatch: /setter\.resetNative\(\)/,
    },
    {
      label: 'ReanimatedSensorContainer.kt',
      path: join(androidMain, 'java/com/swmansion/reanimated/sensor/ReanimatedSensorContainer.kt'),
      patch: patchReanimatedSensorContainer,
      mustMatch: /fun unregisterAll\(\)/,
    },
    {
      label: 'ReanimatedSensorListener.kt',
      path: join(androidMain, 'java/com/swmansion/reanimated/sensor/ReanimatedSensorListener.kt'),
      patch: patchReanimatedSensorListener,
      mustMatch: /setter\.safeSensorSetter\(data, orientationDegrees\)/,
    },
    {
      label: 'KeyboardAnimationManager.kt',
      path: join(androidMain, 'java/com/swmansion/reanimated/keyboard/KeyboardAnimationManager.kt'),
      patch: patchKeyboardAnimationManager,
      mustMatch: /listener\.safeInvoke\(mKeyboard\.getState\(\)\.asInt\(\), mKeyboard\.getHeight\(\)\)/,
    },
    {
      label: 'NativeProxy.kt',
      path: join(androidMain, 'java/com/swmansion/reanimated/NativeProxy.kt'),
      patch: patchNativeProxyKt,
      mustMatch: /reanimatedSensorContainer\.unregisterAll\(\)/,
    },
    {
      label: 'ViewStylesRepository.h',
      path: join(
        process.cwd(),
        'node_modules/react-native-reanimated/Common/cpp/reanimated/CSS/misc/ViewStylesRepository.h',
      ),
      patch: patchViewStylesRepositoryHeader,
      mustMatch: /void clearAllLastMountedRoots\(\);/,
    },
    {
      label: 'ViewStylesRepository.cpp',
      path: join(
        process.cwd(),
        'node_modules/react-native-reanimated/Common/cpp/reanimated/CSS/misc/ViewStylesRepository.cpp',
      ),
      patch: patchViewStylesRepositoryCpp,
      mustMatch: /void ViewStylesRepository::clearAllLastMountedRoots\(\) \{\s*lastMountedRootBySurface_\.clear\(\);/,
    },
    {
      label: 'ReanimatedModuleProxy.cpp',
      path: join(
        process.cwd(),
        'node_modules/react-native-reanimated/Common/cpp/reanimated/NativeModules/ReanimatedModuleProxy.cpp',
      ),
      patch: patchReanimatedModuleProxyCpp,
      mustMatch: /viewStylesRepository_->clearAllLastMountedRoots\(\);/,
    },
  ];

  for (const target of targets) {
    if (!existsSync(target.path)) continue;
    const original = readFileSync(target.path, 'utf8').replace(/\r\n/g, '\n');
    const patched = target.patch(original);
    assert.match(patched, target.mustMatch, `${target.label} patched output must contain the fix`);
    assert.equal(target.patch(patched), patched, `${target.label} patch must be idempotent`);
  }
});

test('shake sensor loader returns unavailable when isAvailableAsync rejects on a linked expo-sensors binary', () => {
  const shakeHost = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');

  // The availability probe gets its own try/catch that returns the unavailable
  // sensor, so a rejection can never reach the outer catch's Reanimated fallback.
  assert.match(
    shakeHost,
    /try \{\s*available = await accel\.isAvailableAsync\(\);\s*\} catch \{[\s\S]*?return UNAVAILABLE_SHAKE_SENSOR;/,
  );
  // Old fall-through shape (probe result used directly, rejection escaping to
  // the outer catch) must stay gone.
  assert.doesNotMatch(
    shakeHost,
    /const available = await accel\.isAvailableAsync\(\);\s*return available \? accel : UNAVAILABLE_SHAKE_SENSOR;/,
  );

  const probeIndex = shakeHost.indexOf('available = await accel.isAvailableAsync();');
  const unavailableReturnIndex = shakeHost.indexOf('return UNAVAILABLE_SHAKE_SENSOR;', probeIndex);
  const legacyFallbackIndex = shakeHost.indexOf('Fall back to Reanimated sensor on legacy native binaries.');
  assert.ok(probeIndex >= 0 && unavailableReturnIndex > probeIndex);
  assert.ok(
    legacyFallbackIndex > unavailableReturnIndex,
    'probe rejection must return unavailable before the legacy Reanimated fallback below',
  );

  // The exact lines other contract tests pin stay intact.
  assert.match(shakeHost, /const UNAVAILABLE_SHAKE_SENSOR: ShakeSensor/);
  assert.match(shakeHost, /return available \? accel : UNAVAILABLE_SHAKE_SENSOR;/);
});

test('OTA reload waits for the foreground before calling reloadAsync', () => {
  const otaSource = readSource('src/utils/otaUpdates.ts');
  const otaReloadSource = readSource('src/utils/otaReload.ts');

  assert.match(otaSource, /OTA_RELOAD_FOREGROUND_POLL_MS\s*=\s*250/);
  assert.match(otaSource, /OTA_RELOAD_FOREGROUND_WAIT_MS\s*=\s*2000/);
  assert.match(otaReloadSource, /currentState !== 'active'/);
  assert.match(otaReloadSource, /OTA reload skipped while the app is not in the foreground/);

  const settleIndex = otaSource.indexOf('await delayMs(OTA_MODAL_DISMISS_SETTLE_MS);');
  const foregroundWaitIndex = otaSource.indexOf('await waitForForegroundBeforeOtaReload({');
  const reloadIndex = otaSource.indexOf('await reloadRef.current!();');
  assert.ok(settleIndex >= 0 && foregroundWaitIndex > settleIndex, 'foreground wait follows the modal settle delay');
  assert.ok(reloadIndex > foregroundWaitIndex, 'reload must only happen after the foreground wait');

  // The established quiesce -> dismiss -> settle -> reload order stays intact.
  assert.match(
    otaSource,
    /await prepareForOtaReload\(\);[\s\S]*?setVisible\(false\);[\s\S]*?await delayMs\(OTA_MODAL_DISMISS_SETTLE_MS\);[\s\S]*?await reloadRef\.current!\(\);/,
  );
});
