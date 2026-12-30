const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  withAndroidManifest,
  withAppDelegate,
  withDangerousMod,
  withMainActivity,
  withMainApplication,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const BRIDGE_MARKER = 'rtx5-binary-tcp-bridge';
const BRIDGE_ANDROID_V2_MARKER = 'rtx5-binary-tcp-bridge-v2';
const BRIDGE_ANDROID_V3_MARKER = 'rtx5-binary-tcp-bridge-v3';
const BRIDGE_ANDROID_V4_MARKER = 'rtx5-binary-tcp-bridge-v4';
const BRIDGE_ANDROID_V5_MARKER = 'rtx5-binary-tcp-bridge-v5';
const BRIDGE_ANDROID_V6_MARKER = 'rtx5-binary-tcp-bridge-v6';
const BRIDGE_ANDROID_V7_MARKER = 'rtx5-binary-tcp-bridge-v7';
const BRIDGE_ANDROID_V8_MARKER = 'rtx5-binary-tcp-bridge-v8';
const DEVICE_AUDIO_PACKAGE_MARKER = 'Rtx5DeviceAudioPackage()';
const WEBVIEW_LIFECYCLE_MARKER = 'rtx5-webview-lifecycle';
const WEBVIEW_LIFECYCLE_V2_MARKER = 'rtx5-webview-lifecycle-v2';
const WEBVIEW_LIFECYCLE_V3_MARKER = 'rtx5-webview-lifecycle-v3';
const DEFAULT_ANDROID_ARCHITECTURES = 'arm64-v8a,armeabi-v7a';
const SUPPORTED_ANDROID_ABIS = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86']);

function resolveAndroidArchitectures() {
  const raw = String(process.env.RTX5_ANDROID_ARCHITECTURES || '').trim();
  if (!raw) return DEFAULT_ANDROID_ARCHITECTURES;
  const filtered = raw
    .split(',')
    .map(s => s.trim())
    .filter(s => SUPPORTED_ANDROID_ABIS.has(s));
  return filtered.length > 0 ? filtered.join(',') : DEFAULT_ANDROID_ARCHITECTURES;
}

const ANDROID_DEVICE_AUDIO_MODULE_KT = `package com.rtx5.app

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.view.View
import android.view.Window
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.interfaces.ExtraWindowEventListener
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

class Rtx5DeviceAudioModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext), LifecycleEventListener {

  // RTX5-DEVICE-AUDIO-LIFECYCLE-V2
  private var receiverRegistered = false
  private var receiverThread: HandlerThread? = null
  private var receiverHandler: Handler? = null
  private var lifecycleListenerRegistered = false
  @Volatile private var cachedSilent: Boolean = false
  @Volatile private var cachedRingerLabel: String = "normal"
  @Volatile private var cachedDndSilenced: Boolean = false
  @Volatile private var cachedRingVolume: Int = 1
  @Volatile private var cachedMediaVolume: Int = 1
  @Volatile private var cacheInitialized: Boolean = false

  private val audioStateReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      emitCurrentAudioState()
    }
  }

  private var extraWindowListenerRegistered = false

  private val extraWindowListener = object : ExtraWindowEventListener {
    override fun onExtraWindowCreate(window: Window) {
      try {
        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.S || Build.VERSION.SDK_INT == Build.VERSION_CODES.S_V2) {
          val decorView: View? = window.decorView
          if (decorView != null) {
            decorView.scrollCaptureHint = View.SCROLL_CAPTURE_HINT_EXCLUDE or View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS
          }
        }
      } catch (_: Throwable) {
      }
    }

    override fun onExtraWindowDestroy(window: Window) {
    }
  }

  override fun getName(): String = "Rtx5DeviceAudio"

  override fun initialize() {
    super.initialize()
    try {
      reactContext.addLifecycleEventListener(this)
      lifecycleListenerRegistered = true
    } catch (_: Throwable) {
      lifecycleListenerRegistered = false
    }
    registerAudioReceivers()
    registerExtraWindowListener()
    try {
      updateCachedAudioState()
    } catch (_: Throwable) {
    }
  }

  override fun invalidate() {
    if (lifecycleListenerRegistered) {
      try {
        reactContext.removeLifecycleEventListener(this)
      } catch (_: Throwable) {
      } finally {
        lifecycleListenerRegistered = false
      }
    }
    unregisterExtraWindowListener()
    unregisterAudioReceivers()
    try {
      receiverThread?.quitSafely()
      receiverThread = null
      receiverHandler = null
    } catch (_: Throwable) {
      receiverThread = null
      receiverHandler = null
    }
    try {
      audioExecutor.execute { releaseTrackPool() }
    } catch (_: Throwable) {
    }
    super.invalidate()
  }

  override fun onHostResume() {
    registerAudioReceivers()
    try {
      audioExecutor.execute {
        try {
          updateCachedAudioState()
        } catch (_: Throwable) {
        }
      }
    } catch (_: Throwable) {
    }
  }

  override fun onHostPause() {
    unregisterAudioReceivers()
  }

  override fun onHostDestroy() {
    unregisterAudioReceivers()
  }

  private fun registerExtraWindowListener() {
    if (extraWindowListenerRegistered) return
    try {
      reactContext.addExtraWindowEventListener(extraWindowListener)
      extraWindowListenerRegistered = true
    } catch (_: Throwable) {
      extraWindowListenerRegistered = false
    }
  }

  private fun unregisterExtraWindowListener() {
    if (!extraWindowListenerRegistered) return
    try {
      reactContext.removeExtraWindowEventListener(extraWindowListener)
    } catch (_: Throwable) {
    } finally {
      extraWindowListenerRegistered = false
    }
  }

  // Lazily starts the dedicated background receiver thread so audio broadcasts
  // are never delivered on the Main Looper.
  private fun ensureReceiverHandler(): Handler? {
    try {
      val existingHandler = receiverHandler
      if (existingHandler != null) {
        return existingHandler
      }
      val thread = HandlerThread("Rtx5DeviceAudioReceiver")
      thread.start()
      val createdHandler = Handler(thread.looper)
      receiverThread = thread
      receiverHandler = createdHandler
      return createdHandler
    } catch (_: Throwable) {
      return null
    }
  }

  private fun registerAudioReceivers() {
    if (receiverRegistered) return
    try {
      val handler = ensureReceiverHandler() ?: return
      val filter = IntentFilter().apply {
        addAction(AudioManager.RINGER_MODE_CHANGED_ACTION)
        addAction("android.media.VOLUME_CHANGED_ACTION")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          addAction(NotificationManager.ACTION_INTERRUPTION_FILTER_CHANGED)
        }
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        reactContext.registerReceiver(audioStateReceiver, filter, null, handler, Context.RECEIVER_NOT_EXPORTED)
      } else {
        reactContext.registerReceiver(audioStateReceiver, filter, null, handler)
      }
      receiverRegistered = true
    } catch (_: Throwable) {
      receiverRegistered = false
    }
  }

  private fun unregisterAudioReceivers() {
    if (!receiverRegistered) return
    try {
      reactContext.unregisterReceiver(audioStateReceiver)
    } catch (_: Throwable) {
    } finally {
      receiverRegistered = false
    }
  }

  private fun updateCachedAudioState(): Boolean {
    val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val ringerMode = audioManager?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL
    val ringVolume = try {
      audioManager?.getStreamVolume(AudioManager.STREAM_RING) ?: 1
    } catch (_: Throwable) {
      1
    }
    val mediaVolume = try {
      audioManager?.getStreamVolume(AudioManager.STREAM_MUSIC) ?: 1
    } catch (_: Throwable) {
      1
    }
    val dndSilenced = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      try {
        val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val filter = nm?.currentInterruptionFilter ?: NotificationManager.INTERRUPTION_FILTER_ALL
        filter == NotificationManager.INTERRUPTION_FILTER_NONE ||
          filter == NotificationManager.INTERRUPTION_FILTER_ALARMS
      } catch (_: Throwable) {
        false
      }
    } else {
      false
    }

    val silent = ringerMode != AudioManager.RINGER_MODE_NORMAL ||
      ringVolume <= 0 ||
      mediaVolume <= 0 ||
      dndSilenced

    val ringerLabel = when (ringerMode) {
      AudioManager.RINGER_MODE_SILENT -> "silent"
      AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
      else -> "normal"
    }

    cachedSilent = silent
    cachedRingerLabel = ringerLabel
    cachedDndSilenced = dndSilenced
    cachedRingVolume = ringVolume
    cachedMediaVolume = mediaVolume
    cacheInitialized = true
    return silent
  }

  private fun buildCachedAudioStateMap(): WritableMap {
    val map = Arguments.createMap()
    map.putBoolean("silent", cachedSilent)
    map.putString("ringerMode", cachedRingerLabel)
    map.putBoolean("dndSilenced", cachedDndSilenced)
    map.putInt("ringVolume", cachedRingVolume)
    map.putInt("mediaVolume", cachedMediaVolume)
    return map
  }

  private fun readAudioState(): WritableMap {
    updateCachedAudioState()
    return buildCachedAudioStateMap()
  }

  private fun emitCurrentAudioState() {
    try {
      val state = readAudioState()
      if (reactContext.hasActiveReactInstance()) {
        reactContext.emitDeviceEvent("rtx5DeviceSilentChanged", state)
      }
    } catch (_: Throwable) {
    }
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun isDeviceSilentSync(): Boolean {
    if (!cacheInitialized) {
      return try {
        updateCachedAudioState()
      } catch (_: Throwable) {
        cachedSilent
      }
    }
    return cachedSilent
  }

  @ReactMethod
  fun getAudioState(promise: Promise) {
    try {
      promise.resolve(readAudioState())
    } catch (err: Throwable) {
      promise.reject("RTX5_DEVICE_AUDIO_ERR", err)
    }
  }

  @ReactMethod
  fun playTradeSound(kind: String?) {
    if (!cacheInitialized) {
      try {
        updateCachedAudioState()
      } catch (_: Throwable) {
      }
    }
    if (cachedSilent) return
    val normalizedKind = when (kind) {
      "sell" -> "sell"
      "close" -> "close"
      else -> "buy"
    }
    try {
      audioExecutor.execute {
        try {
          if (cachedSilent) return@execute
          playTradeSoundOnAudioThread(normalizedKind)
        } catch (_: Throwable) {
        }
      }
    } catch (_: Throwable) {
    }
  }

  private data class TradeSoundNoteSpec(
    val freqHz: Double,
    val startSec: Double,
    val durationSec: Double,
    val gain: Double,
    val decayRate: Double,
    val harmonic2: Double,
    val harmonic3: Double
  )

  private data class TradeSoundRecipe(
    val totalDurationSec: Double,
    val targetPeak: Double,
    val notes: List<TradeSoundNoteSpec>
  )

  companion object {
    private const val TRADE_SOUND_SAMPLE_RATE = 22050
    private const val IDLE_TRACK_RELEASE_MS = 15000L

    private val audioExecutor: ScheduledExecutorService =
      Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "rtx5-trade-audio").apply {
          isDaemon = true
        }
      }

    // Lazily synthesized ~43 KB total 16-bit mono PCM buffers (22.05 kHz) matching tradeSoundWav.ts.
    private val pcmCache = HashMap<String, ShortArray>(3)
    // 3-slot MODE_STATIC AudioTrack pool accessed strictly on audioExecutor and released after 15s idle.
    private val trackPool = HashMap<String, AudioTrack>(3)
    private var idleReleaseTask: ScheduledFuture<*>? = null

    private val RECIPES: Map<String, TradeSoundRecipe> = mapOf(
      "buy" to TradeSoundRecipe(
        totalDurationSec = 0.30,
        targetPeak = 0.84,
        notes = listOf(
          TradeSoundNoteSpec(698.46, 0.000, 0.165, 0.88, 17.5, 0.26, 0.09),
          TradeSoundNoteSpec(1046.50, 0.072, 0.228, 1.00, 13.5, 0.28, 0.11)
        )
      ),
      "sell" to TradeSoundRecipe(
        totalDurationSec = 0.30,
        targetPeak = 0.84,
        notes = listOf(
          TradeSoundNoteSpec(880.00, 0.000, 0.165, 0.90, 17.5, 0.25, 0.09),
          TradeSoundNoteSpec(659.25, 0.072, 0.228, 1.00, 13.0, 0.24, 0.08)
        )
      ),
      "close" to TradeSoundRecipe(
        totalDurationSec = 0.38,
        targetPeak = 0.85,
        notes = listOf(
          TradeSoundNoteSpec(659.25, 0.000, 0.145, 0.78, 19.0, 0.24, 0.08),
          TradeSoundNoteSpec(880.00, 0.056, 0.175, 0.88, 16.5, 0.26, 0.10),
          TradeSoundNoteSpec(1318.51, 0.112, 0.268, 1.00, 11.5, 0.30, 0.12)
        )
      )
    )

    private fun getOrSynthesizePcm(kind: String): ShortArray {
      pcmCache[kind]?.let { return it }
      val recipe = RECIPES[kind] ?: RECIPES.getValue("buy")
      val pcm = synthesizePcm16(recipe)
      pcmCache[kind] = pcm
      return pcm
    }

    private fun synthesizePcm16(recipe: TradeSoundRecipe): ShortArray {
      val sr = TRADE_SOUND_SAMPLE_RATE.toDouble()
      val totalSamples = max(1, (recipe.totalDurationSec * sr).roundToInt())
      val raw = DoubleArray(totalSamples)
      val attackSec = 0.0045
      val tailFadeSec = 0.014
      val twoPi = 2.0 * PI

      for (note in recipe.notes) {
        val startSample = max(0, floor(note.startSec * sr).toInt())
        val endSample = min(totalSamples, ceil((note.startSec + note.durationSec) * sr).toInt())
        for (i in startSample until endSample) {
          val localT = (i - startSample) / sr
          val remainT = note.durationSec - localT
          if (localT < 0.0 || remainT <= 0.0) continue

          val attackEnv = if (localT < attackSec) {
            0.5 - 0.5 * cos((PI * localT) / attackSec)
          } else {
            1.0
          }
          val releaseEnv = if (remainT < tailFadeSec) {
            0.5 - 0.5 * cos((PI * remainT) / tailFadeSec)
          } else {
            1.0
          }
          val decayEnv = exp(-localT * note.decayRate)
          val h2Decay = exp(-localT * (note.decayRate * 1.65))
          val h3Decay = exp(-localT * (note.decayRate * 2.8))

          val phase = twoPi * note.freqHz * localT
          val tone =
            sin(phase) * decayEnv +
              sin(phase * 2.0) * note.harmonic2 * h2Decay +
              sin(phase * 3.0) * note.harmonic3 * h3Decay

          raw[i] += tone * attackEnv * releaseEnv * note.gain
        }
      }

      var peak = 0.0
      for (i in 0 until totalSamples) {
        val av = abs(raw[i])
        if (av > peak) peak = av
      }
      val scale = if (peak > 1e-6) recipe.targetPeak / peak else 0.0
      val pcm = ShortArray(totalSamples)
      for (i in 0 until totalSamples) {
        val clamped = max(-0.98, min(0.98, raw[i] * scale))
        pcm[i] = (clamped * 32767.0).roundToInt().toShort()
      }
      return pcm
    }

    private fun createStaticAudioTrack(pcm: ShortArray): AudioTrack? {
      val bufferSizeInBytes = pcm.size * 2
      val track = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
          val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(TRADE_SOUND_SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
          AudioTrack.Builder()
            .setAudioAttributes(attrs)
            .setAudioFormat(format)
            .setBufferSizeInBytes(bufferSizeInBytes)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .build()
        } else {
          @Suppress("DEPRECATION")
          AudioTrack(
            AudioManager.STREAM_SYSTEM,
            TRADE_SOUND_SAMPLE_RATE,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            bufferSizeInBytes,
            AudioTrack.MODE_STATIC
          )
        }
      } catch (_: Throwable) {
        return null
      }

      if (track.state != AudioTrack.STATE_INITIALIZED) {
        safeReleaseTrack(track)
        return null
      }

      val written = try {
        track.write(pcm, 0, pcm.size)
      } catch (_: Throwable) {
        -1
      }
      if (written <= 0) {
        safeReleaseTrack(track)
        return null
      }
      return track
    }

    private fun tryPlayStaticTrack(track: AudioTrack): Boolean {
      return try {
        if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
          track.stop()
        }
        track.reloadStaticData()
        track.play()
        true
      } catch (_: Throwable) {
        false
      }
    }

    private fun safeReleaseTrack(track: AudioTrack?) {
      if (track == null) return
      try {
        if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
          track.stop()
        }
      } catch (_: Throwable) {
      }
      try {
        track.release()
      } catch (_: Throwable) {
      }
    }

    private fun releaseTrackPool() {
      try {
        idleReleaseTask?.cancel(false)
      } catch (_: Throwable) {
      } finally {
        idleReleaseTask = null
      }
      if (trackPool.isEmpty()) return
      for (track in trackPool.values) {
        safeReleaseTrack(track)
      }
      trackPool.clear()
    }

    private fun scheduleIdleTrackPoolRelease() {
      try {
        idleReleaseTask?.cancel(false)
        idleReleaseTask = audioExecutor.schedule(
          { releaseTrackPool() },
          IDLE_TRACK_RELEASE_MS,
          TimeUnit.MILLISECONDS
        )
      } catch (_: Throwable) {
      }
    }

    private fun playTradeSoundOnAudioThread(kind: String) {
      val pcm = getOrSynthesizePcm(kind)
      var track = trackPool[kind]
      if (track == null || track.state != AudioTrack.STATE_INITIALIZED) {
        safeReleaseTrack(track)
        track = createStaticAudioTrack(pcm)
        if (track != null) {
          trackPool[kind] = track
        }
      }
      if (track == null) return

      var played = tryPlayStaticTrack(track)
      if (!played) {
        trackPool.remove(kind)
        safeReleaseTrack(track)
        val freshTrack = createStaticAudioTrack(pcm)
        if (freshTrack != null) {
          trackPool[kind] = freshTrack
          played = tryPlayStaticTrack(freshTrack)
          if (!played) {
            trackPool.remove(kind)
            safeReleaseTrack(freshTrack)
          }
        }
      }
      if (played) {
        scheduleIdleTrackPoolRelease()
      }
    }
  }
}
`;

const ANDROID_BRIDGE_CAPABILITIES_MODULE_KT = `package com.rtx5.app

import android.app.ActivityManager
import android.content.Context
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule

class Rtx5BridgeCapabilitiesModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "Rtx5BridgeCapabilities"

  override fun getConstants(): MutableMap<String, Any> {
    val constants = HashMap<String, Any>(5)
    var physicalMemoryBytes = 0.0
    var isLowRamDevice = false
    try {
      val activityManager =
        reactContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      if (activityManager != null) {
        val memInfo = ActivityManager.MemoryInfo()
        activityManager.getMemoryInfo(memInfo)
        if (memInfo.totalMem > 0L) {
          physicalMemoryBytes = memInfo.totalMem.toDouble()
        }
        isLowRamDevice = activityManager.isLowRamDevice
      }
    } catch (_: Throwable) {
    }
    val maxHeapBytes = try {
      val maxMem = Runtime.getRuntime().maxMemory()
      if (maxMem > 0L) maxMem.toDouble() else 0.0
    } catch (_: Throwable) {
      0.0
    }
    constants["physicalMemoryBytes"] = physicalMemoryBytes
    constants["isLowRamDevice"] = isLowRamDevice
    constants["maxHeapBytes"] = maxHeapBytes
    constants["bridgeContractVersion"] = 2
    constants["workletsTeardownSafe"] = true
    return constants
  }
}
`;

const ANDROID_DEVICE_AUDIO_PACKAGE_KT = `package com.rtx5.app

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class Rtx5DeviceAudioPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(
      Rtx5DeviceAudioModule(reactContext),
      Rtx5BridgeCapabilitiesModule(reactContext),
    )

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

function withBridgeManifestAttributes(config) {
  return withAndroidManifest(config, async modConfig => {
    const manifest = modConfig.modResults.manifest;
    manifest.$ = manifest.$ || {};
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const hasActivityRecognitionRemoval = manifest['uses-permission'].some(
      p => p?.$?.['android:name'] === 'android.permission.ACTIVITY_RECOGNITION' && p?.$?.['tools:node'] === 'remove',
    );
    if (!hasActivityRecognitionRemoval) {
      manifest['uses-permission'] = manifest['uses-permission'].filter(
        p => p?.$?.['android:name'] !== 'android.permission.ACTIVITY_RECOGNITION',
      );
      manifest['uses-permission'].unshift({
        $: {
          'android:name': 'android.permission.ACTIVITY_RECOGNITION',
          'tools:node': 'remove',
        },
      });
    }
    // Keep SYSTEM_ALERT_WINDOW strictly in src/debug/AndroidManifest.xml so release
    // Play Store builds do not request overlay permission.
    manifest['uses-permission'] = manifest['uses-permission'].filter(
      p => p?.$?.['android:name'] !== 'android.permission.SYSTEM_ALERT_WINDOW',
    );
    const hasAccessNetworkState = manifest['uses-permission'].some(
      p => p?.$?.['android:name'] === 'android.permission.ACCESS_NETWORK_STATE',
    );
    if (!hasAccessNetworkState) {
      manifest['uses-permission'].push({
        $: {
          'android:name': 'android.permission.ACCESS_NETWORK_STATE',
        },
      });
    }
    const mainApplication = manifest.application?.[0];
    if (mainApplication) {
      mainApplication.$ = mainApplication.$ || {};
      mainApplication.$['android:extractNativeLibs'] = 'false';
      // Give ART heap headroom on 1.8–2 GB Android Go devices whose default 128 MiB cap
      // thrashes stop-the-world GC during Fabric touch WritableNativeMap allocations,
      // causing input dispatch ANRs.
      mainApplication.$['android:largeHeap'] = 'true';
      // Rely strictly on network_security_config.xml domain allowlist (loopback + explicit bridge IPs)
      // instead of blanket cleartext HTTP/WS for all internet hosts.
      delete mainApplication.$['android:usesCleartextTraffic'];
    }
    return modConfig;
  });
}

function getNewestGoSourceMtimeMs(dir) {
  let newest = 0;
  if (!fs.existsSync(dir)) return newest;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && (entry.name.endsWith('.go') || entry.name === 'go.mod' || entry.name === 'go.sum')) {
        try {
          const mtime = fs.statSync(fullPath).mtimeMs;
          if (mtime > newest) newest = mtime;
        } catch { }
      }
    }
  }
  return newest;
}

function findAndroidNdkPrebuiltBinDir() {
  const candidates = [];
  if (process.env.ANDROID_NDK_HOME) candidates.push(process.env.ANDROID_NDK_HOME);
  if (process.env.ANDROID_NDK_ROOT) candidates.push(process.env.ANDROID_NDK_ROOT);
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (sdkRoot) {
    const ndkParent = path.join(sdkRoot, 'ndk');
    if (fs.existsSync(ndkParent)) {
      try {
        const versions = fs.readdirSync(ndkParent).sort().reverse();
        for (const ver of versions) {
          candidates.push(path.join(ndkParent, ver));
        }
      } catch { }
    }
  }
  const hostTag = process.platform === 'darwin' ? 'darwin-x86_64' : process.platform === 'win32' ? 'windows-x86_64' : 'linux-x86_64';
  for (const ndkRoot of candidates) {
    const binDir = path.join(ndkRoot, 'toolchains', 'llvm', 'prebuilt', hostTag, 'bin');
    if (fs.existsSync(binDir)) {
      return binDir;
    }
  }
  return null;
}

function findAndroidStripTool(ndkBinDir) {
  if (!ndkBinDir) return null;
  const ext = process.platform === 'win32' ? '.exe' : '';
  const candidate = path.join(ndkBinDir, `llvm-strip${ext}`);
  return fs.existsSync(candidate) ? candidate : null;
}

function stripAndroidSharedLibrary(soPath, stripTool) {
  if (!stripTool || !fs.existsSync(soPath)) return;
  try {
    execFileSync(stripTool, ['--strip-unneeded', soPath], { stdio: 'ignore' });
  } catch {
    // Best-effort strip; keep valid library if strip is unavailable.
  }
}

function maybeBuildAndroidGoBridgeLibs(projectRoot, srcRoot, dstRoot, targetAbis) {
  const bridgeRoot = path.join(projectRoot, 'native', 'rtx5-mobile-bridge');
  const bridgeSrc = path.join(bridgeRoot, 'desktop-clients');
  if (!fs.existsSync(bridgeSrc)) return false;

  const targetAbiSet = new Set(targetAbis);
  const abis = [
    { abi: 'arm64-v8a', goarch: 'arm64', goarm: '', clang: 'aarch64-linux-android24-clang' },
    { abi: 'armeabi-v7a', goarch: 'arm', goarm: '7', clang: 'armv7a-linux-androideabi24-clang' },
    { abi: 'x86_64', goarch: 'amd64', goarm: '', clang: 'x86_64-linux-android24-clang' },
    { abi: 'x86', goarch: '386', goarm: '', clang: 'i686-linux-android24-clang' },
  ].filter(item => targetAbiSet.has(item.abi));

  const newestGoMtime = getNewestGoSourceMtimeMs(bridgeRoot);
  const needsRebuild = abis.some(({ abi }) => {
    const prebuilt = path.join(srcRoot, abi, 'librtx5tcp.so');
    if (!fs.existsSync(prebuilt)) return true;
    try {
      return newestGoMtime > fs.statSync(prebuilt).mtimeMs;
    } catch {
      return true;
    }
  });
  if (!needsRebuild) {
    return false;
  }

  // On EAS / Linux / macOS with Android NDK available, auto-compile fresh librtx5tcp.so
  // from native/rtx5-mobile-bridge (matching iOS build-ios-bridge.sh) so Android builds
  // always ship the latest Go bridge memory limits and JNI hooks.
  const ndkBinDir = findAndroidNdkPrebuiltBinDir();
  if (!ndkBinDir || process.platform === 'win32') {
    if (process.env.EAS_BUILD && process.platform !== 'win32') {
      throw new Error(
        '[RTX5TCP] Go bridge sources are newer than native/jniLibs/*/librtx5tcp.so and no Android NDK toolchain was found on EAS; refusing to ship stale prebuilt .so files.',
      );
    }
    console.warn('[RTX5TCP] Go bridge sources are newer than native/jniLibs/*/librtx5tcp.so; skipping local Windows/no-NDK auto-compile and using existing prebuilt .so files.');
    return false;
  }

  try {
    let goPathEnv = `/tmp/rtx5-go/go/bin:/opt/homebrew/bin:/usr/local/go/bin:/usr/local/bin:${process.env.PATH || ''}`;
    let hasCompatibleGo = false;
    try {
      const goVer = execFileSync('go', ['version'], { env: { ...process.env, PATH: goPathEnv }, encoding: 'utf8' });
      if (/go1\.(25|26|27|28)/.test(goVer)) {
        hasCompatibleGo = true;
      }
    } catch { }

    if (!hasCompatibleGo) {
      const goOs = process.platform === 'darwin' ? 'darwin' : 'linux';
      const goArch = process.arch === 'arm64' ? 'arm64' : 'amd64';
      console.log(`[RTX5TCP] Downloading Go 1.27.4 for ${goOs}-${goArch} to compile Android librtx5tcp.so...`);
      execFileSync('bash', [
        '-euo',
        'pipefail',
        '-c',
        `rm -rf /tmp/rtx5-go && mkdir -p /tmp/rtx5-go && curl -fsSL "https://go.dev/dl/go1.27.4.${goOs}-${goArch}.tar.gz" | tar -xz -C /tmp/rtx5-go`,
      ], { stdio: 'inherit' });
      goPathEnv = `/tmp/rtx5-go/go/bin:${goPathEnv}`;
    }

    const stripTool = findAndroidStripTool(ndkBinDir);
    for (const target of abis) {
      const ccPath = path.join(ndkBinDir, target.clang);
      if (!fs.existsSync(ccPath)) {
        throw new Error(`Missing NDK compiler: ${ccPath}`);
      }
      const outDir = path.join(dstRoot, target.abi);
      fs.mkdirSync(outDir, { recursive: true });
      const outFile = path.join(outDir, 'librtx5tcp.so');
      console.log(`[RTX5TCP] Compiling Android librtx5tcp.so (${target.abi})...`);
      const is64Bit = target.abi === 'arm64-v8a' || target.abi === 'x86_64';
      const cgoLdflags = [
        process.env.CGO_LDFLAGS || '',
        ...(is64Bit ? ['-Wl,-z,max-page-size=16384'] : []),
      ]
        .filter(Boolean)
        .join(' ');
      const goLdflags = is64Bit
        ? '-s -w -extldflags=-Wl,-z,max-page-size=16384'
        : '-s -w';
      const buildEnv = {
        ...process.env,
        PATH: goPathEnv,
        CGO_ENABLED: '1',
        GOOS: 'android',
        GOARCH: target.goarch,
        CC: ccPath,
      };
      if (cgoLdflags) {
        buildEnv.CGO_LDFLAGS = cgoLdflags;
      }
      if (target.goarm) {
        buildEnv.GOARM = target.goarm;
      } else {
        delete buildEnv.GOARM;
      }
      execFileSync(
        'go',
        ['build', '-mod=vendor', '-buildmode=c-shared', '-trimpath', `-ldflags=${goLdflags}`, '-o', outFile, './cmd/rtx5-mobile-bridge'],
        { cwd: bridgeSrc, env: buildEnv, stdio: 'inherit' },
      );
      stripAndroidSharedLibrary(outFile, stripTool);
      try {
        fs.chmodSync(outFile, 0o755);
      } catch { }
    }
    console.log(`[RTX5TCP] Built ${abis.length} Android librtx5tcp.so binaries (${abis.map(t => t.abi).join(', ')}) from updated Go sources.`);
    return true;
  } catch (err) {
    if (process.env.CI || process.env.EAS_BUILD) {
      throw new Error(
        `[RTX5TCP] Android Go bridge compilation failed in CI/EAS; refusing to ship stale prebuilt native/jniLibs/*/librtx5tcp.so: ${err?.message || err}`,
      );
    }
    console.warn('[RTX5TCP] Android Go auto-compile failed; falling back to prebuilt native/jniLibs/*/librtx5tcp.so:', err?.message || err);
    return false;
  }
}

function pruneStaleAbiDirs(dstRoot, targetAbis) {
  if (!fs.existsSync(dstRoot)) return;
  const targetAbiSet = new Set(targetAbis);
  let entries;
  try {
    entries = fs.readdirSync(dstRoot, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!targetAbiSet.has(entry.name)) {
      const staleDir = path.join(dstRoot, entry.name);
      try {
        fs.rmSync(staleDir, { recursive: true, force: true });
        console.log(`[RTX5TCP] Pruned stale non-target ABI jniLibs directory: ${entry.name}`);
      } catch (err) {
        console.warn(`[RTX5TCP] Failed to prune stale ABI directory ${entry.name}:`, err?.message || err);
      }
    }
  }
}

function ensureAndroidAppBuildGradleAbiFilters(platformProjectRoot) {
  const appBuildGradlePath = path.join(platformProjectRoot, 'app', 'build.gradle');
  if (!fs.existsSync(appBuildGradlePath)) return;
  const contents = fs.readFileSync(appBuildGradlePath, 'utf8');
  if (contents.includes('rtx5-abi-filters') || contents.includes('abiFilters')) {
    return;
  }
  const snippet = [
    '',
    '        // rtx5-abi-filters: keep packaged native ABIs aligned with reactNativeArchitectures.',
    "        def configuredArchitectures = (project.findProperty('reactNativeArchitectures') ?: '')",
    '            .toString()',
    "            .split(',')",
    '            .collect { it.trim() }',
    '            .findAll { !it.isEmpty() }',
    '        if (!configuredArchitectures.isEmpty()) {',
    '            ndk {',
    '                abiFilters.addAll(configuredArchitectures)',
    '            }',
    '        }',
  ].join('\n');
  const updated = contents.replace(
    /(buildConfigField\s+"String",\s+"REACT_NATIVE_RELEASE_LEVEL",[^\r\n]*)/,
    `$1${snippet}`,
  );
  if (updated !== contents) {
    fs.writeFileSync(appBuildGradlePath, updated, 'utf8');
  }
}

function ensureAndroidNavBarContrastStyles(platformProjectRoot) {
  const resRoot = path.join(platformProjectRoot, 'app', 'src', 'main', 'res');
  const valuesStylesPath = path.join(resRoot, 'values', 'styles.xml');
  if (fs.existsSync(valuesStylesPath)) {
    let baseStyles = fs.readFileSync(valuesStylesPath, 'utf8');
    if (!baseStyles.includes('name="Base.AppTheme"')) {
      baseStyles = baseStyles.replace(
        /<style name="AppTheme" parent="Theme\.AppCompat\.DayNight\.NoActionBar">([\s\S]*?)<\/style>/,
        '<style name="Base.AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">$1</style>\n  <style name="AppTheme" parent="Base.AppTheme" />',
      );
      fs.writeFileSync(valuesStylesPath, baseStyles, 'utf8');
    }
  }
  const v29Dir = path.join(resRoot, 'values-v29');
  fs.mkdirSync(v29Dir, { recursive: true });
  const v29StylesPath = path.join(v29Dir, 'styles.xml');
  const v29StylesContent = [
    '<resources>',
    '  <style name="AppTheme" parent="Base.AppTheme">',
    '    <item name="android:enforceNavigationBarContrast">false</item>',
    '  </style>',
    '</resources>',
    '',
  ].join('\n');
  fs.writeFileSync(v29StylesPath, v29StylesContent, 'utf8');
}

function withBridgeJniLibsCopy(config) {
  return withDangerousMod(config, [
    'android',
    async modConfig => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const platformProjectRoot = modConfig.modRequest.platformProjectRoot;
      const srcRoot = path.join(projectRoot, 'native', 'jniLibs');
      const dstRoot = path.join(platformProjectRoot, 'app', 'src', 'main', 'jniLibs');

      const targetArchitectures = resolveAndroidArchitectures();
      const targetAbis = targetArchitectures.split(',');
      const stripTool = findAndroidStripTool(findAndroidNdkPrebuiltBinDir());

      pruneStaleAbiDirs(dstRoot, targetAbis);

      const builtFromSource = maybeBuildAndroidGoBridgeLibs(projectRoot, srcRoot, dstRoot, targetAbis);
      if (!builtFromSource) {
        for (const abi of targetAbis) {
          const srcFile = path.join(srcRoot, abi, 'librtx5tcp.so');
          const dstDir = path.join(dstRoot, abi);
          const dstFile = path.join(dstDir, 'librtx5tcp.so');
          if (fs.existsSync(srcFile)) {
            fs.mkdirSync(dstDir, { recursive: true });
            fs.copyFileSync(srcFile, dstFile);
            stripAndroidSharedLibrary(dstFile, stripTool);
            try {
              fs.chmodSync(dstFile, 0o755);
            } catch { }
          }
        }
      }

      const wrapperPropsPath = path.join(platformProjectRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
      if (fs.existsSync(wrapperPropsPath)) {
        const wrapperProps = fs.readFileSync(wrapperPropsPath, 'utf8').replace(/networkTimeout=\d+/g, 'networkTimeout=60000');
        fs.writeFileSync(wrapperPropsPath, wrapperProps, 'utf8');
      }

      const gradlePropsPath = path.join(platformProjectRoot, 'gradle.properties');
      if (fs.existsSync(gradlePropsPath)) {
        const gradleProps = fs
          .readFileSync(gradlePropsPath, 'utf8')
          .replace(/reactNativeArchitectures=.*/g, `reactNativeArchitectures=${targetArchitectures}`)
          .replace(/expo\.useLegacyPackaging=.*/g, 'expo.useLegacyPackaging=false')
          .replace(/org\.gradle\.jvmargs=.*/g, 'org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m -Djava.net.preferIPv4Stack=true');
        fs.writeFileSync(gradlePropsPath, gradleProps, 'utf8');
      }

      ensureAndroidAppBuildGradleAbiFilters(platformProjectRoot);
      ensureAndroidNavBarContrastStyles(platformProjectRoot);

      const kotlinPkgDir = path.join(platformProjectRoot, 'app', 'src', 'main', 'java', 'com', 'rtx5', 'app');
      fs.mkdirSync(kotlinPkgDir, { recursive: true });
      fs.writeFileSync(path.join(kotlinPkgDir, 'Rtx5DeviceAudioModule.kt'), ANDROID_DEVICE_AUDIO_MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(kotlinPkgDir, 'Rtx5BridgeCapabilitiesModule.kt'), ANDROID_BRIDGE_CAPABILITIES_MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(kotlinPkgDir, 'Rtx5DeviceAudioPackage.kt'), ANDROID_DEVICE_AUDIO_PACKAGE_KT, 'utf8');

      return modConfig;
    },
  ]);
}

function withBridgeMainApplicationLauncher(config) {
  return withMainApplication(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes(DEVICE_AUDIO_PACKAGE_MARKER)) {
      contents = contents.replace(
        /(PackageList\(this\)\.packages\.apply\s*\{)/,
        `$1\n          add(${DEVICE_AUDIO_PACKAGE_MARKER})`,
      );
    }
    if (contents.includes(BRIDGE_ANDROID_V8_MARKER)) {
      modConfig.modResults.contents = contents;
      return modConfig;
    }

    if (
      contents.includes(BRIDGE_ANDROID_V7_MARKER) ||
      contents.includes(BRIDGE_ANDROID_V6_MARKER) ||
      contents.includes(BRIDGE_ANDROID_V5_MARKER) ||
      contents.includes(BRIDGE_ANDROID_V4_MARKER) ||
      contents.includes(BRIDGE_ANDROID_V3_MARKER) ||
      contents.includes(BRIDGE_ANDROID_V2_MARKER) ||
      contents.includes(BRIDGE_MARKER) ||
      contents.includes('rtx5-okhttp-concurrency')
    ) {
      // Upgrade stale v1/v2/v3 MainApplication.kt files in-place during incremental
      // `expo prebuild` by stripping legacy call sites and injected helper methods first.
      contents = contents.replace(
        /^[ \t]*(?:configureRtx5OkHttpDispatcher|startRtx5BinaryTcpBridge|registerRtx5BridgeLifecycleCallbacks|registerRtx5NetworkCallback)\(\)[ \t]*\r?\n/gm,
        '',
      );
      const legacyStart = contents.search(/[ \t]*private external fun nativeStartRtx5Bridge\(/);
      const legacyLastBrace = contents.lastIndexOf('}');
      if (legacyStart !== -1 && legacyLastBrace > legacyStart) {
        contents = contents.slice(0, legacyStart).replace(/\s+$/, '\n') + '\n}\n';
      }
    }

    const helperMethod = `
  private external fun nativeStartRtx5Bridge(dataDir: String)
  private external fun nativeEnsureRtx5BridgeActive(dataDir: String): Boolean
  private external fun nativeSuspendRtx5Bridge()
  private external fun nativeTrimRtx5BridgeMemory()
  private external fun nativeNotifyRtx5NetworkChanged()

  private val rtx5LifecycleExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
  @Volatile private var rtx5HasStartedActivity = false
  @Volatile private var rtx5StartedActivities = 0
  @Volatile private var rtx5WasBackgrounded = false
  @Volatile private var lastActivityStoppedAtMs = 0L
  @Volatile private var lastAndroidNetworkHandle = -1L
  @Volatile private var lastAndroidNetworkChangeAtMs = 0L
  private val lastJsMemoryWarningAtMs = java.util.concurrent.atomic.AtomicLong(0L)
  @Volatile private var rtx5SharedOkHttpClient: okhttp3.OkHttpClient? = null
  private val rtx5OkHttpLock = Any()

  private fun startRtx5BinaryTcpBridge() {
    // ${BRIDGE_ANDROID_V8_MARKER}
    // Load librtx5tcp.so and launch its in-process loopback listener off the
    // Android Main UI Thread so Application.onCreate() never stalls cold start
    // (legacy v1/v2 builds blocked the main thread up to 1,200ms).
    // nativeStartRtx5Bridge() binds 127.0.0.1:18404 asynchronously on a Go
    // goroutine, so return immediately without a 1,200ms socket polling loop.
    val bridgeDataDir = filesDir.absolutePath
    rtx5LifecycleExecutor.execute {
      try {
        // Prevent Go's 10ms SIGURG async preemption signals from colliding with Android ART
        // libsigchain / sentry-native signal stacks inside c-shared librtx5tcp.so
        // (RTX5-MOBILE-E SIGSEGV & RTX5-MOBILE-13 SIGABRT). Must run before dlopen().
        try {
          android.system.Os.setenv("GODEBUG", "asyncpreemptoff=1", false)
        } catch (_: Throwable) {
        }
        System.loadLibrary("rtx5tcp")
        try {
          nativeStartRtx5Bridge(bridgeDataDir)
        } catch (jniErr: Throwable) {
          android.util.Log.w("RTX5TCP", "nativeStartRtx5Bridge JNI call fallback to JNI_OnLoad", jniErr)
        }
        android.util.Log.i("RTX5TCP", "librtx5tcp.so started in-process on background executor")
        return@execute
      } catch (outer: Throwable) {
        android.util.Log.e("RTX5TCP", "startRtx5BinaryTcpBridge fatal error", outer)
      }
    }
  }

  private fun registerRtx5BridgeLifecycleCallbacks() {
    val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
    val pendingSuspendRunnable = Runnable {
      if (rtx5StartedActivities == 0) {
        rtx5WasBackgrounded = true
        rtx5LifecycleExecutor.execute {
          try {
            nativeSuspendRtx5Bridge()
          } catch (_: UnsatisfiedLinkError) {
            // Older prebuilt librtx5tcp.so without suspend hook.
          } catch (_: Throwable) {
          }
        }
      }
    }
    registerActivityLifecycleCallbacks(object : android.app.Application.ActivityLifecycleCallbacks {
      override fun onActivityCreated(activity: android.app.Activity, savedInstanceState: android.os.Bundle?) {
        try {
          if (android.os.Build.VERSION.SDK_INT == android.os.Build.VERSION_CODES.S || android.os.Build.VERSION.SDK_INT == android.os.Build.VERSION_CODES.S_V2) {
            val decorView = activity.window?.decorView
            if (decorView != null) {
              decorView.scrollCaptureHint = android.view.View.SCROLL_CAPTURE_HINT_EXCLUDE or android.view.View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS
            }
          }
        } catch (_: Throwable) {
        }
      }
      override fun onActivityStarted(activity: android.app.Activity) {
        rtx5HasStartedActivity = true
        mainHandler.removeCallbacks(pendingSuspendRunnable)
        val stoppedAtMs = lastActivityStoppedAtMs
        val resumedFromBackground = rtx5StartedActivities == 0 && rtx5WasBackgrounded
        val resumedAfterFreezerWindow =
          rtx5StartedActivities == 0 &&
          stoppedAtMs > 0L &&
          android.os.SystemClock.elapsedRealtime() - stoppedAtMs >= 1_000L
        lastActivityStoppedAtMs = 0L
        rtx5StartedActivities += 1
        if (resumedFromBackground || resumedAfterFreezerWindow) {
          rtx5WasBackgrounded = false
          rtx5LifecycleExecutor.execute {
            try {
              nativeEnsureRtx5BridgeActive(filesDir.absolutePath)
            } catch (_: UnsatisfiedLinkError) {
              // Older prebuilt librtx5tcp.so without resume hook.
            } catch (_: Throwable) {
            }
          }
        }
      }
      override fun onActivityResumed(activity: android.app.Activity) {}
      override fun onActivityPaused(activity: android.app.Activity) {}
      override fun onActivityStopped(activity: android.app.Activity) {
        rtx5StartedActivities = kotlin.math.max(0, rtx5StartedActivities - 1)
        val inMultiWindowOrPip = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N &&
          (activity.isInMultiWindowMode || activity.isInPictureInPictureMode)
        if (rtx5StartedActivities == 0 && !activity.isChangingConfigurations && !inMultiWindowOrPip) {
          lastActivityStoppedAtMs = android.os.SystemClock.elapsedRealtime()
          mainHandler.removeCallbacks(pendingSuspendRunnable)
          mainHandler.postDelayed(pendingSuspendRunnable, 1_500L)
        }
      }
      override fun onActivitySaveInstanceState(activity: android.app.Activity, outState: android.os.Bundle) {}
      override fun onActivityDestroyed(activity: android.app.Activity) {}
    })
    registerRtx5NetworkCallback()
  }

  private fun registerRtx5NetworkCallback() {
    if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.N) {
      return
    }
    try {
      val cm = getSystemService(android.content.Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return
      cm.registerDefaultNetworkCallback(object : android.net.ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: android.net.Network) {
          val handle = try {
            network.networkHandle
          } catch (_: Throwable) {
            network.hashCode().toLong()
          }
          val prev = lastAndroidNetworkHandle
          lastAndroidNetworkHandle = handle
          if (prev == -1L || prev == handle) {
            return
          }
          if (rtx5StartedActivities <= 0) {
            return
          }
          val nowMs = android.os.SystemClock.elapsedRealtime()
          if (nowMs - lastAndroidNetworkChangeAtMs < 1_000L) {
            return
          }
          lastAndroidNetworkChangeAtMs = nowMs
          rtx5LifecycleExecutor.execute {
            try {
              nativeNotifyRtx5NetworkChanged()
            } catch (_: UnsatisfiedLinkError) {
              // Older prebuilt librtx5tcp.so without network-change hook.
            } catch (_: Throwable) {
            }
          }
        }
      })
    } catch (err: Throwable) {
      android.util.Log.w("RTX5TCP", "Failed to register ConnectivityManager default network callback", err)
    }
  }

  private fun emitJsMemoryWarning() {
    if (!rtx5HasStartedActivity) return
    // rtx5-binary-tcp-bridge-v8: at most one JS memoryWarning per 15s.
    // onTrimMemory/onLowMemory can repeat in bursts while the system is
    // under pressure; each emit wakes JS-side trim subscribers, so an
    // unthrottled burst stampedes Hermes GC. The AtomicLong CAS makes the
    // check-and-stamp atomic across the main/background callers.
    val nowMs = android.os.SystemClock.elapsedRealtime()
    while (true) {
      val lastEmitMs = lastJsMemoryWarningAtMs.get()
      if (lastEmitMs != 0L && nowMs - lastEmitMs < 15_000L) return
      if (lastJsMemoryWarningAtMs.compareAndSet(lastEmitMs, nowMs)) break
    }
    try {
      val reactContext = reactHost.currentReactContext ?: return
      if (reactContext.hasActiveReactInstance()) {
        reactContext.emitDeviceEvent("memoryWarning", null)
      }
    } catch (_: Throwable) {
    }
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
      rtx5LifecycleExecutor.execute {
        try {
          nativeTrimRtx5BridgeMemory()
        } catch (_: UnsatisfiedLinkError) {
        } catch (_: Throwable) {
        }
      }
    }
    // rtx5-binary-tcp-bridge-v8: JS memoryWarning fires only at
    // TRIM_MEMORY_RUNNING_CRITICAL (15) / TRIM_MEMORY_COMPLETE (80) under
    // the 15s rate limit in emitJsMemoryWarning(). RUNNING_LOW (10) no
    // longer wakes JS (the Go trim above still runs), and BACKGROUND (40)
    // stays excluded from the JS emit entirely.
    val isTrueMemoryPressure =
      level == android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
      level == android.content.ComponentCallbacks2.TRIM_MEMORY_COMPLETE
    if (isTrueMemoryPressure) {
      emitJsMemoryWarning()
    }
  }

  override fun onLowMemory() {
    super.onLowMemory()
    rtx5LifecycleExecutor.execute {
      try {
        nativeTrimRtx5BridgeMemory()
      } catch (_: UnsatisfiedLinkError) {
      } catch (_: Throwable) {
      }
    }
    emitJsMemoryWarning()
  }

  private fun configureRtx5OkHttpDispatcher() {
    // rtx5-okhttp-concurrency
    try {
      com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
        rtx5SharedOkHttpClient ?: synchronized(rtx5OkHttpLock) {
          rtx5SharedOkHttpClient ?: run {
            val client = com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this)
              .connectionPool(okhttp3.ConnectionPool(8, 25, java.util.concurrent.TimeUnit.SECONDS))
              .connectTimeout(15, java.util.concurrent.TimeUnit.SECONDS)
              .writeTimeout(15, java.util.concurrent.TimeUnit.SECONDS)
              .readTimeout(0, java.util.concurrent.TimeUnit.SECONDS)
              .build()
            client.dispatcher.maxRequests = 48
            client.dispatcher.maxRequestsPerHost = 16
            rtx5SharedOkHttpClient = client
            client
          }
        }
      }
    } catch (err: Throwable) {
      android.util.Log.w("RTX5TCP", "Failed to configure OkHttp Dispatcher concurrency", err)
    }
  }
`;

    contents = contents.replace(
      /super\.onCreate\(\)/,
      `super.onCreate()\n    configureRtx5OkHttpDispatcher()\n    startRtx5BinaryTcpBridge()\n    registerRtx5BridgeLifecycleCallbacks()`,
    );

    const lastBrace = contents.lastIndexOf('}');
    if (lastBrace !== -1) {
      contents =
        contents.slice(0, lastBrace) +
        helperMethod +
        '\n}\n';
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withBridgeMainActivityWebViewLifecycle(config) {
  return withMainActivity(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (contents.includes(WEBVIEW_LIFECYCLE_V3_MARKER)) {
      return modConfig;
    }

    // v1 and v2 blocks are stripped below and replaced with v3 in place.
    // The v1 marker is a prefix of the v2 marker text, so the legacy slice
    // starting at '// ' + WEBVIEW_LIFECYCLE_MARKER also matches a v2 block.
    if (contents.includes(WEBVIEW_LIFECYCLE_MARKER)) {
      const legacyMarkerIdx = contents.indexOf('// ' + WEBVIEW_LIFECYCLE_MARKER);
      const legacyLastBrace = contents.lastIndexOf('}');
      if (legacyMarkerIdx !== -1 && legacyLastBrace > legacyMarkerIdx) {
        contents = contents.slice(0, legacyMarkerIdx).replace(/\s+$/, '\n') + '\n}\n';
      }
    }

    if (!contents.includes('applyAndroid12ScrollCaptureExclusion(window?.decorView)')) {
      contents = contents.replace(
        /super\.onCreate\(null\)/,
        `super.onCreate(null)\n    applyAndroid12ScrollCaptureExclusion(window?.decorView)`,
      );
    }

    const webViewLifecycleMethods = `
  // ${WEBVIEW_LIFECYCLE_V3_MARKER}
  private val rtx5CachedWebViews = java.util.ArrayList<java.lang.ref.WeakReference<android.webkit.WebView>>(4)

  private fun applyAndroid12ScrollCaptureExclusion(view: android.view.View?) {
    if (view == null) return
    if (android.os.Build.VERSION.SDK_INT == android.os.Build.VERSION_CODES.S || android.os.Build.VERSION.SDK_INT == android.os.Build.VERSION_CODES.S_V2) {
      try {
        view.scrollCaptureHint = android.view.View.SCROLL_CAPTURE_HINT_EXCLUDE or android.view.View.SCROLL_CAPTURE_HINT_EXCLUDE_DESCENDANTS
      } catch (_: Throwable) {
      }
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      applyAndroid12ScrollCaptureExclusion(window?.decorView)
    }
  }

  // Discover attached WebViews into the cache. This O(decorView-tree) walk
  // runs only on resume (foreground), never inside onPause().
  private fun collectAttachedWebViews(
    root: android.view.View?,
    out: java.util.ArrayList<java.lang.ref.WeakReference<android.webkit.WebView>>,
  ) {
    if (root == null) return
    if (root is android.webkit.WebView) {
      if (root.isAttachedToWindow) {
        out.add(java.lang.ref.WeakReference(root))
      }
      return
    }
    if (root is android.view.ViewGroup) {
      for (i in 0 until root.childCount) {
        collectAttachedWebViews(root.getChildAt(i), out)
      }
    }
  }

  // Pause/resume ONLY the cached WebViews: O(k), k <= cache size, no
  // decorView walk. Null/detached entries are pruned in place.
  private fun setCachedWebViewsPaused(paused: Boolean) {
    for (i in rtx5CachedWebViews.size - 1 downTo 0) {
      val webView = rtx5CachedWebViews[i].get()
      if (webView == null || !webView.isAttachedToWindow) {
        rtx5CachedWebViews.removeAt(i)
        continue
      }
      if (webView.windowToken == null) continue
      try { if (paused) webView.onPause() else webView.onResume() } catch (_: Throwable) {}
    }
  }

  override fun onPause() {
    super.onPause()
    if (!isChangingConfigurations) {
      // Deliberately no view-tree traversal here: onPause must stay O(k)
      // over the resume-populated cache (empty on a cold launch that is
      // backgrounded before resume finished, which is then a no-op).
      setCachedWebViewsPaused(true)
      // Clear any focused EditText in O(1) so Android's ImeFocusController does not
      // fire synchronous IInputMethodManager.startInputOrWindowGainedFocus Binder IPC
      // during background window-focus transitions (RTX5-MOBILE-38).
      try {
        val focused = currentFocus
        if (focused is android.widget.EditText) {
          focused.clearFocus()
        }
      } catch (_: Throwable) {}
    }
  }

  override fun onResume() {
    super.onResume()
    rtx5CachedWebViews.clear()
    collectAttachedWebViews(window?.decorView, rtx5CachedWebViews)
    setCachedWebViewsPaused(false)
  }
`;

    const lastBrace = contents.lastIndexOf('}');
    if (lastBrace !== -1) {
      contents =
        contents.slice(0, lastBrace) +
        webViewLifecycleMethods +
        '\n}\n';
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withWindowsShortCxxPath(config) {
  return withProjectBuildGradle(config, modConfig => {
    const marker = 'rtx5-windows-short-cxx';
    if (modConfig.modResults.contents.includes(marker)) {
      return modConfig;
    }
    modConfig.modResults.contents += `\n// ${marker}\nif (System.getProperty('os.name').toLowerCase().contains('windows')) {\n  subprojects { sub ->\n    sub.plugins.withId('com.android.library') {\n      sub.androidComponents.finalizeDsl { ext ->\n        if (ext.externalNativeBuild.cmake.path != null && ext.externalNativeBuild.cmake.buildStagingDirectory == null) {\n          ext.externalNativeBuild.cmake.buildStagingDirectory = new File("C:/r5/\${sub.name}")\n        }\n      }\n    }\n  }\n}\n`;
    return modConfig;
  });
}

function withIosAppDelegateBridgeLauncher(config) {
  return withAppDelegate(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (contents.includes(BRIDGE_MARKER)) {
      return modConfig;
    }

    const lang = modConfig.modResults.language;
    if (lang === 'swift') {
      const swiftSnippet = [
        '',
        `    // ${BRIDGE_MARKER}`,
        '    if let rtx5BridgeCls = NSClassFromString("Rtx5BinaryTcpBridgeLoader") as? NSObject.Type {',
        '      let rtx5Sel = NSSelectorFromString("ensureBridgeReady")',
        '      if rtx5BridgeCls.responds(to: rtx5Sel) {',
        '        _ = rtx5BridgeCls.perform(rtx5Sel)',
        '      }',
        '    }',
      ].join('\n');

      const didFinishSwiftRe = /(func\s+application\s*\([\s\S]*?didFinishLaunchingWithOptions[\s\S]*?\)\s*->\s*Bool\s*\{)/;
      if (didFinishSwiftRe.test(contents)) {
        contents = contents.replace(didFinishSwiftRe, `$1${swiftSnippet}`);
      }
    } else {
      const objcSnippet = [
        '',
        `  // ${BRIDGE_MARKER}`,
        '  Class rtx5BridgeCls = NSClassFromString(@"Rtx5BinaryTcpBridgeLoader");',
        '  SEL rtx5Sel = NSSelectorFromString(@"ensureBridgeReady");',
        '  if (rtx5BridgeCls && [rtx5BridgeCls respondsToSelector:rtx5Sel]) {',
        '#pragma clang diagnostic push',
        '#pragma clang diagnostic ignored "-Warc-performSelector-leaks"',
        '    [rtx5BridgeCls performSelector:rtx5Sel];',
        '#pragma clang diagnostic pop',
        '  }',
      ].join('\n');

      const didFinishObjcRe = /(-\s*\(BOOL\)\s*application:[\s\S]*?didFinishLaunchingWithOptions:[\s\S]*?\{)/;
      if (didFinishObjcRe.test(contents)) {
        contents = contents.replace(didFinishObjcRe, `$1${objcSnippet}`);
      }
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

function withIosBinaryTcpBridge(config) {
  return withDangerousMod(config, [
    'ios',
    async modConfig => {
      const platformProjectRoot = modConfig.modRequest.platformProjectRoot;
      const podDir = path.join(platformProjectRoot, 'Rtx5BinaryTcpBridge');
      fs.mkdirSync(podDir, { recursive: true });

      const buildScriptPath = path.join(podDir, 'build-ios-bridge.sh');
      const buildScriptContent = [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"',
        'PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"',
        'BRIDGE_ROOT="$PROJECT_ROOT/native/rtx5-mobile-bridge"',
        'BRIDGE_SRC="$BRIDGE_ROOT/desktop-clients"',
        'TARGET_SDK="iphoneos"',
        'TARGET_ARCH="arm64"',
        'if [ "${RTX5_IOS_SIMULATOR:-0}" = "1" ]; then',
        '  TARGET_SDK="iphonesimulator"',
        '  HOST_ARCH="$(uname -m)"',
        '  if [ "$HOST_ARCH" = "arm64" ]; then TARGET_ARCH="arm64"; else TARGET_ARCH="x86_64"; fi',
        'fi',
        'STAMP_FILE="$SCRIPT_DIR/.librtx5tcp.target"',
        'EXPECTED_TARGET="${TARGET_SDK}:${TARGET_ARCH}"',
        '',
        'if [ -f "$SCRIPT_DIR/librtx5tcp.a" ] && [ -f "$STAMP_FILE" ] && [ "$(cat "$STAMP_FILE")" = "$EXPECTED_TARGET" ]; then',
        '  NEWER_SRC="$(find "$BRIDGE_ROOT" \\( -name "*.go" -o -name "go.mod" -o -name "go.sum" \\) -newer "$SCRIPT_DIR/librtx5tcp.a" -print -quit 2>/dev/null || true)"',
        '  if [ -z "$NEWER_SRC" ]; then',
        '    echo "[RTX5TCP] librtx5tcp.a ($EXPECTED_TARGET) is up to date"',
        '    exit 0',
        '  fi',
        '  echo "[RTX5TCP] Go bridge sources changed ($NEWER_SRC); rebuilding librtx5tcp.a..."',
        'fi',
        '',
        'export PATH="/tmp/rtx5-go/go/bin:/opt/homebrew/bin:/usr/local/go/bin:/usr/local/bin:$PATH"',
        'NEED_GO=1',
        'if command -v go >/dev/null 2>&1; then',
        '  GO_VER="$(go version | awk \'{print $3}\')"',
        '  case "$GO_VER" in',
        '    go1.25*|go1.26*|go1.27*|go1.28*) NEED_GO=0 ;;',
        '  esac',
        'fi',
        'if [ "$NEED_GO" -eq 1 ]; then',
        '  ARCH="$(uname -m)"',
        '  if [ "$ARCH" = "arm64" ]; then GO_ARCH="arm64"; else GO_ARCH="amd64"; fi',
        '  echo "[RTX5TCP] Downloading Go 1.27.4 for darwin-${GO_ARCH}..."',
        '  rm -rf /tmp/rtx5-go',
        '  mkdir -p /tmp/rtx5-go',
        '  curl -fsSL "https://go.dev/dl/go1.27.4.darwin-${GO_ARCH}.tar.gz" | tar -xz -C /tmp/rtx5-go',
        '  export PATH="/tmp/rtx5-go/go/bin:$PATH"',
        'fi',
        '',
        'CLANG_PATH="$(xcrun --sdk "$TARGET_SDK" --find clang)"',
        'SDK_PATH="$(xcrun --sdk "$TARGET_SDK" --show-sdk-path)"',
        'CC_WRAPPER="/tmp/rtx5-ios-clang.sh"',
        'if [ "$TARGET_SDK" = "iphonesimulator" ]; then',
        '  cat > "$CC_WRAPPER" <<EOF',
        '#!/bin/sh',
        'exec "$CLANG_PATH" -target "${TARGET_ARCH}-apple-ios16.4-simulator" -isysroot "$SDK_PATH" "\\$@"',
        'EOF',
        '  if [ "$TARGET_ARCH" = "arm64" ]; then GO_TARGET_ARCH="arm64"; else GO_TARGET_ARCH="amd64"; fi',
        'else',
        '  cat > "$CC_WRAPPER" <<EOF',
        '#!/bin/sh',
        'exec "$CLANG_PATH" -arch arm64 -isysroot "$SDK_PATH" -miphoneos-version-min=16.4 "\\$@"',
        'EOF',
        '  GO_TARGET_ARCH="arm64"',
        'fi',
        'chmod +x "$CC_WRAPPER"',
        '',
        'echo "[RTX5TCP] Compiling Go Binary TCP Bridge (librtx5tcp.a) for ${EXPECTED_TARGET}..."',
        'cd "$BRIDGE_SRC"',
        'CGO_ENABLED=1 GOOS=ios GOARCH="$GO_TARGET_ARCH" CC="$CC_WRAPPER" \\',
        '  go build -mod=vendor -buildmode=c-archive -trimpath -ldflags="-s -w" \\',
        '  -o "$SCRIPT_DIR/librtx5tcp.a" ./cmd/rtx5-mobile-bridge',
        'printf "%s" "$EXPECTED_TARGET" > "$STAMP_FILE"',
        'echo "[RTX5TCP] Built $SCRIPT_DIR/librtx5tcp.a ($EXPECTED_TARGET)"',
        '',
      ].join('\n');
      fs.writeFileSync(buildScriptPath, buildScriptContent, 'utf8');
      try {
        fs.chmodSync(buildScriptPath, 0o755);
      } catch { }

      const objcLoaderPath = path.join(podDir, 'Rtx5BinaryTcpBridgeLoader.m');
      const objcLoaderContent = [
        '#import <Foundation/Foundation.h>',
        '#import <AVFoundation/AVFoundation.h>',
        '#import <UIKit/UIKit.h>',
        '#import <Network/Network.h>',
        '#import <objc/runtime.h>',
        '#if __has_include(<React/RCTBridgeModule.h>)',
        '#import <React/RCTBridgeModule.h>',
        '#define RTX5_HAS_RCT_BRIDGE_MODULE 1',
        '#else',
        '#define RTX5_HAS_RCT_BRIDGE_MODULE 0',
        '#endif',
        '#include <dlfcn.h>',
        '#include <math.h>',
        '#include <signal.h>',
        '#include <stdint.h>',
        '#include <sys/socket.h>',
        '#include <sys/time.h>',
        '#include <netinet/in.h>',
        '#include <arpa/inet.h>',
        '#include <unistd.h>',
        '#include <string.h>',
        '',
        'extern void Rtx5StartMobileBridge(const char* cDataDir);',
        'extern int Rtx5EnsureMobileBridgeActive(const char* cDataDir);',
        'extern void Rtx5SuspendMobileBridge(void);',
        'extern void Rtx5TrimMobileBridgeMemory(void);',
        'extern void Rtx5NotifyMobileNetworkChanged(void);',
        '',
        'static void rtx5IgnoreSigpipe(void) {',
        '  struct sigaction sa;',
        '  memset(&sa, 0, sizeof(sa));',
        '  sa.sa_handler = SIG_IGN;',
        '  sigemptyset(&sa.sa_mask);',
        '  sa.sa_flags = 0;',
        '  if (sigaction(SIGPIPE, &sa, NULL) != 0) {',
        '    signal(SIGPIPE, SIG_IGN);',
        '  }',
        '}',
        '',
        '// Synchronously pause Sentry iOS AppHang tracking on the native main thread BEFORE',
        '// iOS suspends the process so Low Power Mode never freezes JS before pause arrives',
        '// (`RTX5-MOBILE-3` 1262s & `RTX5-MOBILE-R` 60s suspended-span false positives).',
        'static void rtx5PauseSentryAppHangTracking(void) {',
        '  SEL pauseSel = NSSelectorFromString(@"pauseAppHangTracking");',
        '  Class sentryCls = NSClassFromString(@"SentrySDK");',
        '  if (!sentryCls) {',
        '    sentryCls = NSClassFromString(@"_TtC6Sentry9SentrySDK");',
        '  }',
        '  if (sentryCls && [sentryCls respondsToSelector:pauseSel]) {',
        '#pragma clang diagnostic push',
        '#pragma clang diagnostic ignored "-Warc-performSelector-leaks"',
        '    [sentryCls performSelector:pauseSel];',
        '#pragma clang diagnostic pop',
        '  }',
        '}',
        '',
        'static void rtx5ReassertSigpipeOnMainIfNeeded(void) {',
        '  rtx5IgnoreSigpipe();',
        '  if (![NSThread isMainThread]) {',
        '    dispatch_async(dispatch_get_main_queue(), ^{',
        '      rtx5IgnoreSigpipe();',
        '    });',
        '  }',
        '}',
        '',
        'static nw_path_monitor_t gRtx5PathMonitor = nil;',
        'static BOOL gRtx5AppInBackground = NO;',
        'static BOOL gRtx5HasInitialPath = NO;',
        'static nw_path_status_t gRtx5LastPathStatus = nw_path_status_invalid;',
        'static int gRtx5LastInterfaceMask = -1;',
        'static CFAbsoluteTime gRtx5LastNetNotifyAt = 0.0;',
        'typedef void (*Rtx5SentryStartOptionsIMP)(id, SEL, id);',
        'typedef void (*Rtx5SentryStartConfigureIMP)(id, SEL, id);',
        'typedef void (*Rtx5RNSentryInitNativeSdkIMP)(id, SEL, id, id, id);',
        'typedef void (*Rtx5RNSentryInitNativeSdkRejecterIMP)(id, SEL, id, id, id);',
        'typedef void (*Rtx5SentryStartWithOptionsObjectIMP)(id, SEL, id);',
        'typedef void (*Rtx5RNSentryStartWithErrorIMP)(id, SEL, id, NSError * __autoreleasing *);',
        'typedef void (*Rtx5RNSentryStartWithVersionIMP)(id, SEL, id, id);',
        'typedef void (*Rtx5RNSentrySDKStartIMP)(id, SEL);',
        'typedef void (*Rtx5RNSentrySDKStartWithConfigureIMP)(id, SEL, id);',
        'typedef void (*Rtx5SentryInternalStartOptionsIMP)(id, SEL, id);',
        'typedef void (*Rtx5SentryInternalInstallIntegrationsIMP)(id, SEL);',
        'static Rtx5SentryStartOptionsIMP gOrigSentryStartWithOptionsIMP = NULL;',
        'static Rtx5SentryStartConfigureIMP gOrigSentryStartWithConfigureIMP = NULL;',
        'static Rtx5RNSentryInitNativeSdkIMP gOrigRNSentryInitNativeSdkIMP = NULL;',
        'static Rtx5RNSentryInitNativeSdkRejecterIMP gOrigRNSentryInitNativeSdkRejecterIMP = NULL;',
        'static Rtx5SentryStartWithOptionsObjectIMP gOrigSentryStartWithOptionsObjectIMP = NULL;',
        'static Rtx5RNSentryStartWithErrorIMP gOrigRNSentryStartWithErrorIMP = NULL;',
        'static Rtx5RNSentryStartWithVersionIMP gOrigRNSentryStartWithVersionIMP = NULL;',
        'static Rtx5RNSentrySDKStartIMP gOrigRNSentrySDKStartIMP = NULL;',
        'static Rtx5RNSentrySDKStartWithConfigureIMP gOrigRNSentrySDKStartWithConfigureIMP = NULL;',
        'static Rtx5SentryInternalStartOptionsIMP gOrigSentryInternalStartWithOptionsIMP = NULL;',
        'static Rtx5SentryInternalInstallIntegrationsIMP gOrigSentryInternalInstallIntegrationsIMP = NULL;',
        'static BOOL gRtx5SentryOptionsGuarded = NO;',
        'static BOOL gRtx5SentryConfigureGuarded = NO;',
        'static BOOL gRtx5RNSentryInitGuarded = NO;',
        'static BOOL gRtx5RNSentryInitRejecterGuarded = NO;',
        'static BOOL gRtx5SentryOptionsObjectGuarded = NO;',
        'static BOOL gRtx5RNSentryStartWithErrorGuarded = NO;',
        'static BOOL gRtx5RNSentryStartWithVersionGuarded = NO;',
        'static BOOL gRtx5RNSentrySDKStartGuarded = NO;',
        'static BOOL gRtx5RNSentrySDKConfigureGuarded = NO;',
        'static BOOL gRtx5SentryInternalStartOptionsGuarded = NO;',
        'static BOOL gRtx5SentryInternalInstallIntegrationsGuarded = NO;',
        'static Class gRtx5SwizzledSentryCls = Nil;',
        'static BOOL gRtx5SentrySigpipeGuardComplete = NO;',
        '',
        'typedef NSURLSessionConfiguration * _Nullable (^Rtx5URLSessionConfigProvider)(void);',
        'typedef void (*Rtx5SetRCTSessionProviderFn)(Rtx5URLSessionConfigProvider);',
        '',
        '#if RTX5_HAS_RCT_BRIDGE_MODULE',
        '@interface Rtx5DeviceAudio : NSObject <RCTBridgeModule>',
        '+ (dispatch_queue_t)audioQueue;',
        '+ (void)releaseIdlePlayers;',
        '@end',
        '#endif',
        '',
        '@interface Rtx5BinaryTcpBridgeLoader : NSObject',
        '+ (nullable id)ensureBridgeReady;',
        '+ (void)handleForegroundResume;',
        '+ (void)handleBackgroundSuspend;',
        '+ (void)handleMemoryWarning;',
        '+ (void)installSentrySigpipeGuard;',
        '+ (void)installSentryInternalSigpipeGuard;',
        '+ (void)configureAmbientAudioSession;',
        '+ (void)configureAmbientAudioSessionAsync;',
        '@end',
        '',
        '@implementation Rtx5BinaryTcpBridgeLoader',
        '',
        '+ (void)load {',
        `  // ${BRIDGE_MARKER}`,
        '  // Ignore process-wide SIGPIPE (Apple QA1842) before any socket I/O runs so writing',
        '  // to an iOS background-reclaimed BSD/loopback/Go socket returns EPIPE instead of',
        '  // killing the app with fatal Signal 13 (`RTX5-MOBILE-3` / `RTX5-MOBILE-6`).',
        '  signal(SIGPIPE, SIG_IGN);',
        '  rtx5IgnoreSigpipe();',
        '  // Install Sentry SIGPIPE guard immediately in +load (pure ObjC runtime, zero Go calls)',
        '  // so even native AppDelegate/Expo Sentry auto-init restores SIG_IGN synchronously.',
        '  [self installSentrySigpipeGuard];',
        '  // IMPORTANT: Never call into the Go c-archive inside +load.',
        '  // Apple dyld runs ObjC +load BEFORE __TEXT,__init_offsets (Go _rt0_arm64_ios_lib).',
        '  // Register pure UIKit lifecycle observers here; AppDelegate.didFinishLaunchingWithOptions',
        '  // calls +ensureBridgeReady after dyld constructors complete and before JS starts.',
        '  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];',
        '  [center addObserverForName:UIApplicationDidFinishLaunchingNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    [self ensureBridgeReady];',
        '  }];',
        '  [center addObserverForName:UIApplicationWillResignActiveNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    // Re-assert SIG_IGN and pause Sentry AppHang tracking synchronously on native main',
        '    // before iOS suspends the process (`RTX5-MOBILE-3` / `RTX5-MOBILE-6` / `RTX5-MOBILE-R`).',
        '    rtx5PauseSentryAppHangTracking();',
        '    signal(SIGPIPE, SIG_IGN);',
        '    rtx5IgnoreSigpipe();',
        '  }];',
        '  [center addObserverForName:UIApplicationDidEnterBackgroundNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    rtx5PauseSentryAppHangTracking();',
        '    [self handleBackgroundSuspend];',
        '  }];',
        '  [center addObserverForName:UIApplicationWillEnterForegroundNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    [self handleForegroundResume];',
        '  }];',
        '  [center addObserverForName:UIApplicationDidReceiveMemoryWarningNotification',
        '                      object:nil',
        '                       queue:nil',
        '                  usingBlock:^(__unused NSNotification *note) {',
        '    rtx5PauseSentryAppHangTracking();',
        '    [self handleMemoryWarning];',
        '  }];',
        '  // Scene-based foreground & background transitions (RTX5-MOBILE-N): re-assert SIG_IGN',
        '  // immediately on scene deactivate/foreground and ensure scene-based background entry',
        '  // suspends the Go bridge even if UIApplicationDidEnterBackground arrives late.',
        '  if (@available(iOS 13.0, *)) {',
        '    [center addObserverForName:UISceneWillDeactivateNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      rtx5PauseSentryAppHangTracking();',
        '      signal(SIGPIPE, SIG_IGN);',
        '      rtx5IgnoreSigpipe();',
        '    }];',
        '    [center addObserverForName:UISceneDidEnterBackgroundNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      rtx5PauseSentryAppHangTracking();',
        '      [self handleBackgroundSuspend];',
        '    }];',
        '    [center addObserverForName:UISceneWillEnterForegroundNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      signal(SIGPIPE, SIG_IGN);',
        '      rtx5IgnoreSigpipe();',
        '    }];',
        '    [center addObserverForName:UISceneDidActivateNotification',
        '                        object:nil',
        '                         queue:nil',
        '                    usingBlock:^(__unused NSNotification *note) {',
        '      signal(SIGPIPE, SIG_IGN);',
        '      rtx5IgnoreSigpipe();',
        '      [self installSentrySigpipeGuard];',
        '    }];',
        '  }',
        '}',
        '',
        '+ (NSString *)bridgeDataDir {',
        '  NSArray<NSString *> *paths = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES);',
        '  return paths.firstObject ?: NSTemporaryDirectory();',
        '}',
        '',
        '+ (BOOL)isLocalBridgeListening {',
        '  int sock = socket(AF_INET, SOCK_STREAM, 0);',
        '  if (sock < 0) {',
        '    return NO;',
        '  }',
        '  int noSigPipe = 1;',
        '  setsockopt(sock, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, sizeof(noSigPipe));',
        '  struct timeval tv;',
        '  tv.tv_sec = 0;',
        '  tv.tv_usec = 100000;',
        '  setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));',
        '  setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));',
        '  struct sockaddr_in addr;',
        '  memset(&addr, 0, sizeof(addr));',
        '  addr.sin_family = AF_INET;',
        '  addr.sin_port = htons(18404);',
        '  inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);',
        '  int res = connect(sock, (struct sockaddr *)&addr, sizeof(addr));',
        '  close(sock);',
        '  return res == 0;',
        '}',
        '',
        '+ (void)configureURLSessionConcurrency {',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    Rtx5URLSessionConfigProvider provider = ^NSURLSessionConfiguration * _Nullable(void) {',
        '      NSURLSessionConfiguration *config = [NSURLSessionConfiguration defaultSessionConfiguration];',
        '      config.HTTPMaximumConnectionsPerHost = 16;',
        '      config.URLCache = nil;',
        '      config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;',
        '      config.waitsForConnectivity = NO;',
        '      config.networkServiceType = NSURLNetworkServiceTypeResponsiveData;',
        '      config.timeoutIntervalForRequest = 45.0;',
        '      config.timeoutIntervalForResource = 604800.0;',
        '      config.HTTPShouldSetCookies = YES;',
        '      config.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyAlways;',
        '      config.HTTPCookieStorage = [NSHTTPCookieStorage sharedHTTPCookieStorage];',
        '      return config;',
        '    };',
        '',
        '    // 1. React Native RCTHTTPRequestHandler (XMLHttpRequest / whatwg-fetch)',
        '    Rtx5SetRCTSessionProviderFn setRctProvider =',
        '      (Rtx5SetRCTSessionProviderFn)dlsym(RTLD_DEFAULT, "RCTSetCustomNSURLSessionConfigurationProvider");',
        '    if (setRctProvider != NULL) {',
        '      setRctProvider(provider);',
        '    }',
        '',
        '    // 2. Expo SDK 58 ExpoFetchModule (WinterCG globalThis.fetch)',
        '    Class exFetchExt = NSClassFromString(@"EXFetchCustomExtension");',
        '    SEL setExpoSel = NSSelectorFromString(@"setCustomURLSessionConfigurationProvider:");',
        '    if (exFetchExt && [exFetchExt respondsToSelector:setExpoSel]) {',
        '      dispatch_block_t applyExpo = ^{',
        '#pragma clang diagnostic push',
        '#pragma clang diagnostic ignored "-Warc-performSelector-leaks"',
        '        [exFetchExt performSelector:setExpoSel withObject:provider];',
        '#pragma clang diagnostic pop',
        '      };',
        '      if ([NSThread isMainThread]) {',
        '        applyExpo();',
        '      } else {',
        '        dispatch_sync(dispatch_get_main_queue(), applyExpo);',
        '      }',
        '    }',
        '  });',
        '}',
        '',
        '+ (dispatch_queue_t)webSocketDelegateQueue {',
        '  static dispatch_queue_t queue = nil;',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    dispatch_queue_attr_t attr = dispatch_queue_attr_make_with_qos_class(',
        '      DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INITIATED, 0);',
        '    queue = dispatch_queue_create("com.rtx5.websocket.delegate", attr);',
        '  });',
        '  return queue;',
        '}',
        '',
        '+ (void)configureWebSocketDelegateQueue {',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    // Offload RCTWebSocketModule (and SRWebSocket delegateDispatchQueue) off',
        '    // dispatch_get_main_queue() onto a dedicated serial background queue so',
        '    // market/order WebSocket frames and base64 decoding never stall the 120Hz',
        '    // UIKit Main Thread. Verified thread-safe in RN 0.88: RCTWebSocketModule',
        '    // touches zero UIKit APIs, RCTBlobManager serializes on methodQueue +',
        '    // std::mutex, and RCTEventEmitter invokes JS via thread-safe RuntimeExecutor.',
        '    Class wsCls = NSClassFromString(@"RCTWebSocketModule");',
        '    if (!wsCls) {',
        '      return;',
        '    }',
        '    Method methodQueueMethod = class_getInstanceMethod(wsCls, @selector(methodQueue));',
        '    if (!methodQueueMethod) {',
        '      return;',
        '    }',
        '    dispatch_queue_t wsQueue = [self webSocketDelegateQueue];',
        '    IMP offloadedImp = imp_implementationWithBlock(^dispatch_queue_t(__unused id selfObj) {',
        '      return wsQueue;',
        '    });',
        '    method_setImplementation(methodQueueMethod, offloadedImp);',
        '  });',
        '}',
        '',
        '+ (void)scheduleDeferredSigpipeReassert {',
        '  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(250 * NSEC_PER_MSEC)), [self lifecycleQueue], ^{',
        '    rtx5IgnoreSigpipe();',
        '    signal(SIGPIPE, SIG_IGN);',
        '  });',
        '  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1000 * NSEC_PER_MSEC)), [self lifecycleQueue], ^{',
        '    rtx5IgnoreSigpipe();',
        '    signal(SIGPIPE, SIG_IGN);',
        '  });',
        '  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2500 * NSEC_PER_MSEC)), [self lifecycleQueue], ^{',
        '    rtx5IgnoreSigpipe();',
        '    signal(SIGPIPE, SIG_IGN);',
        '  });',
        '}',
        '',
        '+ (void)installSentrySigpipeGuard {',
        '  // Close the Frame-0 SIGPIPE race window to zero milliseconds: SentryCrash',
        '  // (Sentry-cocoa) installs its signal handlers inside +[SentrySDK start...] /',
        '  // +[SentrySDKInternal installIntegrations], briefly replacing SIG_IGN for SIGPIPE.',
        '  // Wrapping the Swift runtime class (`_TtC6Sentry9SentrySDK`), legacy `SentrySDK`,',
        '  // `SentrySDKInternal`, and RNSentry entry points restores SIG_IGN via sigaction()',
        '  // synchronously before and after every start call plus on the main queue when',
        '  // invoked off-main (`RTX5-MOBILE-P` / `RTX5-MOBILE-H` / `RTX5-MOBILE-C`).',
        '  rtx5IgnoreSigpipe();',
        '  signal(SIGPIPE, SIG_IGN);',
        '  @synchronized(self) {',
        '    Class sentryCls = NSClassFromString(@"_TtC6Sentry9SentrySDK");',
        '    if (!sentryCls) {',
        '      sentryCls = NSClassFromString(@"SentrySDK");',
        '    }',
        '    if (!sentryCls) {',
        '      sentryCls = NSClassFromString(@"SentrySDKInternal");',
        '    }',
        '    if (sentryCls) {',
        '      gRtx5SwizzledSentryCls = sentryCls;',
        '      if (!gRtx5SentryOptionsGuarded) {',
        '        SEL startWithOptionsSel = @selector(startWithOptions:);',
        '        Method startWithOptionsMethod = class_getClassMethod(sentryCls, startWithOptionsSel);',
        '        if (startWithOptionsMethod) {',
        '          gOrigSentryStartWithOptionsIMP = (Rtx5SentryStartOptionsIMP)method_getImplementation(startWithOptionsMethod);',
        '          IMP rtx5StartWithOptionsImp = imp_implementationWithBlock(^(id selfObj, id arg) {',
        '            rtx5IgnoreSigpipe();',
        '            if (gOrigSentryStartWithOptionsIMP) {',
        '              gOrigSentryStartWithOptionsIMP(selfObj, startWithOptionsSel, arg);',
        '            }',
        '            signal(SIGPIPE, SIG_IGN);',
        '            rtx5ReassertSigpipeOnMainIfNeeded();',
        '            [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '          });',
        '          method_setImplementation(startWithOptionsMethod, rtx5StartWithOptionsImp);',
        '          gRtx5SentryOptionsGuarded = YES;',
        '        }',
        '      }',
        '      if (!gRtx5SentryConfigureGuarded) {',
        '        SEL startWithConfigureSel = @selector(startWithConfigureOptions:);',
        '        Method startWithConfigureMethod = class_getClassMethod(sentryCls, startWithConfigureSel);',
        '        if (startWithConfigureMethod) {',
        '          gOrigSentryStartWithConfigureIMP = (Rtx5SentryStartConfigureIMP)method_getImplementation(startWithConfigureMethod);',
        '          IMP rtx5StartWithConfigureImp = imp_implementationWithBlock(^(id selfObj, id arg) {',
        '            rtx5IgnoreSigpipe();',
        '            if (gOrigSentryStartWithConfigureIMP) {',
        '              gOrigSentryStartWithConfigureIMP(selfObj, startWithConfigureSel, arg);',
        '            }',
        '            signal(SIGPIPE, SIG_IGN);',
        '            rtx5ReassertSigpipeOnMainIfNeeded();',
        '            [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '          });',
        '          method_setImplementation(startWithConfigureMethod, rtx5StartWithConfigureImp);',
        '          gRtx5SentryConfigureGuarded = YES;',
        '        }',
        '      }',
        '    }',
        '    Class rnSentryCls = NSClassFromString(@"RNSentry");',
        '    if (rnSentryCls && !gRtx5RNSentryInitGuarded) {',
        '      SEL initNativeSdkSel = NSSelectorFromString(@"initNativeSdk:resolve:reject:");',
        '      Method initNativeSdkMethod = class_getInstanceMethod(rnSentryCls, initNativeSdkSel);',
        '      if (initNativeSdkMethod) {',
        '        gOrigRNSentryInitNativeSdkIMP = (Rtx5RNSentryInitNativeSdkIMP)method_getImplementation(initNativeSdkMethod);',
        '        IMP rtx5InitImp = imp_implementationWithBlock(^(id selfObj, id arg1, id arg2, id arg3) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigRNSentryInitNativeSdkIMP) {',
        '            gOrigRNSentryInitNativeSdkIMP(selfObj, initNativeSdkSel, arg1, arg2, arg3);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(initNativeSdkMethod, rtx5InitImp);',
        '        gRtx5RNSentryInitGuarded = YES;',
        '      }',
        '    }',
        '    if (rnSentryCls && !gRtx5RNSentryInitRejecterGuarded) {',
        '      SEL initNativeSdkRejecterSel = NSSelectorFromString(@"initNativeSdk:resolve:rejecter:");',
        '      Method initNativeSdkRejecterMethod = class_getInstanceMethod(rnSentryCls, initNativeSdkRejecterSel);',
        '      if (initNativeSdkRejecterMethod) {',
        '        gOrigRNSentryInitNativeSdkRejecterIMP = (Rtx5RNSentryInitNativeSdkRejecterIMP)method_getImplementation(initNativeSdkRejecterMethod);',
        '        IMP rtx5InitRejecterImp = imp_implementationWithBlock(^(id selfObj, id arg1, id arg2, id arg3) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigRNSentryInitNativeSdkRejecterIMP) {',
        '            gOrigRNSentryInitNativeSdkRejecterIMP(selfObj, initNativeSdkRejecterSel, arg1, arg2, arg3);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(initNativeSdkRejecterMethod, rtx5InitRejecterImp);',
        '        gRtx5RNSentryInitRejecterGuarded = YES;',
        '      }',
        '    }',
        '    if (sentryCls && !gRtx5SentryOptionsObjectGuarded) {',
        '      SEL startWithOptionsObjectSel = NSSelectorFromString(@"startWithOptionsObject:");',
        '      Method startWithOptionsObjectMethod = class_getClassMethod(sentryCls, startWithOptionsObjectSel);',
        '      if (startWithOptionsObjectMethod) {',
        '        gOrigSentryStartWithOptionsObjectIMP = (Rtx5SentryStartWithOptionsObjectIMP)method_getImplementation(startWithOptionsObjectMethod);',
        '        IMP rtx5StartWithOptionsObjectImp = imp_implementationWithBlock(^(id selfObj, id arg) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigSentryStartWithOptionsObjectIMP) {',
        '            gOrigSentryStartWithOptionsObjectIMP(selfObj, startWithOptionsObjectSel, arg);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(startWithOptionsObjectMethod, rtx5StartWithOptionsObjectImp);',
        '        gRtx5SentryOptionsObjectGuarded = YES;',
        '      }',
        '    }',
        '    Class rnSentryStartCls = NSClassFromString(@"RNSentryStart");',
        '    if (rnSentryStartCls && !gRtx5RNSentryStartWithErrorGuarded) {',
        '      SEL startWithOptionsErrorSel = NSSelectorFromString(@"startWithOptions:error:");',
        '      Method startWithOptionsErrorMethod = class_getClassMethod(rnSentryStartCls, startWithOptionsErrorSel);',
        '      if (startWithOptionsErrorMethod) {',
        '        gOrigRNSentryStartWithErrorIMP = (Rtx5RNSentryStartWithErrorIMP)method_getImplementation(startWithOptionsErrorMethod);',
        '        IMP rtx5StartWithOptionsErrorImp = imp_implementationWithBlock(^(id selfObj, id arg1, NSError * __autoreleasing *arg2) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigRNSentryStartWithErrorIMP) {',
        '            gOrigRNSentryStartWithErrorIMP(selfObj, startWithOptionsErrorSel, arg1, arg2);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(startWithOptionsErrorMethod, rtx5StartWithOptionsErrorImp);',
        '        gRtx5RNSentryStartWithErrorGuarded = YES;',
        '      }',
        '    }',
        '    if (rnSentryStartCls && !gRtx5RNSentryStartWithVersionGuarded) {',
        '      SEL startWithOptionsJsVersionSel = NSSelectorFromString(@"startWithOptions:jsSdkVersion:");',
        '      Method startWithOptionsJsVersionMethod = class_getClassMethod(rnSentryStartCls, startWithOptionsJsVersionSel);',
        '      if (startWithOptionsJsVersionMethod) {',
        '        gOrigRNSentryStartWithVersionIMP = (Rtx5RNSentryStartWithVersionIMP)method_getImplementation(startWithOptionsJsVersionMethod);',
        '        IMP rtx5StartWithOptionsJsVersionImp = imp_implementationWithBlock(^(id selfObj, id arg1, id arg2) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigRNSentryStartWithVersionIMP) {',
        '            gOrigRNSentryStartWithVersionIMP(selfObj, startWithOptionsJsVersionSel, arg1, arg2);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(startWithOptionsJsVersionMethod, rtx5StartWithOptionsJsVersionImp);',
        '        gRtx5RNSentryStartWithVersionGuarded = YES;',
        '      }',
        '    }',
        '    Class rnSentrySDKCls = NSClassFromString(@"RNSentrySDK");',
        '    if (rnSentrySDKCls && !gRtx5RNSentrySDKStartGuarded) {',
        '      SEL rnSentrySDKStartSel = NSSelectorFromString(@"start");',
        '      Method rnSentrySDKStartMethod = class_getClassMethod(rnSentrySDKCls, rnSentrySDKStartSel);',
        '      if (rnSentrySDKStartMethod) {',
        '        gOrigRNSentrySDKStartIMP = (Rtx5RNSentrySDKStartIMP)method_getImplementation(rnSentrySDKStartMethod);',
        '        IMP rtx5RNSentrySDKStartImp = imp_implementationWithBlock(^(id selfObj) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigRNSentrySDKStartIMP) {',
        '            gOrigRNSentrySDKStartIMP(selfObj, rnSentrySDKStartSel);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(rnSentrySDKStartMethod, rtx5RNSentrySDKStartImp);',
        '        gRtx5RNSentrySDKStartGuarded = YES;',
        '      }',
        '    }',
        '    if (rnSentrySDKCls && !gRtx5RNSentrySDKConfigureGuarded) {',
        '      SEL rnSentrySDKStartWithConfigureSel = NSSelectorFromString(@"startWithConfigureOptions:");',
        '      Method rnSentrySDKStartWithConfigureMethod = class_getClassMethod(rnSentrySDKCls, rnSentrySDKStartWithConfigureSel);',
        '      if (rnSentrySDKStartWithConfigureMethod) {',
        '        gOrigRNSentrySDKStartWithConfigureIMP = (Rtx5RNSentrySDKStartWithConfigureIMP)method_getImplementation(rnSentrySDKStartWithConfigureMethod);',
        '        IMP rtx5RNSentrySDKStartWithConfigureImp = imp_implementationWithBlock(^(id selfObj, id arg) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigRNSentrySDKStartWithConfigureIMP) {',
        '            gOrigRNSentrySDKStartWithConfigureIMP(selfObj, rnSentrySDKStartWithConfigureSel, arg);',
        '          }',
        '          signal(SIGPIPE, SIG_IGN);',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(rnSentrySDKStartWithConfigureMethod, rtx5RNSentrySDKStartWithConfigureImp);',
        '        gRtx5RNSentrySDKConfigureGuarded = YES;',
        '      }',
        '    }',
        '    [self installSentryInternalSigpipeGuard];',
        '    // Track completeness: RNSentry ships either reject: or rejecter: depending on',
        '    // version, and SentrySDK exposes at least one start selector alongside',
        '    // SentrySDKInternal. If classes were not loaded yet at +load, this stays NO',
        '    // and foreground/scene activation retries install safely via per-selector latches.',
        '    gRtx5SentrySigpipeGuardComplete = gRtx5SwizzledSentryCls != Nil && (gRtx5SentryOptionsGuarded || gRtx5SentryConfigureGuarded || gRtx5SentryOptionsObjectGuarded) && (gRtx5RNSentryInitGuarded || gRtx5RNSentryInitRejecterGuarded) && (gRtx5SentryInternalStartOptionsGuarded || gRtx5SentryInternalInstallIntegrationsGuarded);',
        '  }',
        '}',
        '',
        '+ (dispatch_queue_t)lifecycleQueue {',
        '  static dispatch_queue_t queue = nil;',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    queue = dispatch_queue_create("com.rtx5.bridge.lifecycle", DISPATCH_QUEUE_SERIAL);',
        '  });',
        '  return queue;',
        '}',
        '',
        '+ (void)installSentryInternalSigpipeGuard {',
        '  // sentry-cocoa 9.x exposes pure ObjC SentrySDKInternal where +startWithOptions:',
        '  // and +installIntegrations arm SentryCrashMonitor_Signal. Guard both selectors',
        '  // directly in addition to _TtC6Sentry9SentrySDK so async main-queue integration',
        '  // installs never leave SIGPIPE unignored.',
        '  @synchronized(self) {',
        '    Class sentryInternalCls = NSClassFromString(@"SentrySDKInternal");',
        '    if (!sentryInternalCls) {',
        '      return;',
        '    }',
        '    if (!gRtx5SentryInternalStartOptionsGuarded && sentryInternalCls != gRtx5SwizzledSentryCls) {',
        '      SEL internalStartSel = @selector(startWithOptions:);',
        '      Method internalStartMethod = class_getClassMethod(sentryInternalCls, internalStartSel);',
        '      if (internalStartMethod) {',
        '        gOrigSentryInternalStartWithOptionsIMP = (Rtx5SentryInternalStartOptionsIMP)method_getImplementation(internalStartMethod);',
        '        IMP rtx5InternalStartImp = imp_implementationWithBlock(^(id selfObj, id arg) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigSentryInternalStartWithOptionsIMP) {',
        '            gOrigSentryInternalStartWithOptionsIMP(selfObj, internalStartSel, arg);',
        '          }',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(internalStartMethod, rtx5InternalStartImp);',
        '        gRtx5SentryInternalStartOptionsGuarded = YES;',
        '      }',
        '    }',
        '    if (!gRtx5SentryInternalInstallIntegrationsGuarded) {',
        '      SEL installIntegrationsSel = NSSelectorFromString(@"installIntegrations");',
        '      Method installIntegrationsMethod = class_getClassMethod(sentryInternalCls, installIntegrationsSel);',
        '      if (installIntegrationsMethod) {',
        '        gOrigSentryInternalInstallIntegrationsIMP = (Rtx5SentryInternalInstallIntegrationsIMP)method_getImplementation(installIntegrationsMethod);',
        '        IMP rtx5InstallIntegrationsImp = imp_implementationWithBlock(^(id selfObj) {',
        '          rtx5IgnoreSigpipe();',
        '          if (gOrigSentryInternalInstallIntegrationsIMP) {',
        '            gOrigSentryInternalInstallIntegrationsIMP(selfObj, installIntegrationsSel);',
        '          }',
        '          rtx5ReassertSigpipeOnMainIfNeeded();',
        '          [Rtx5BinaryTcpBridgeLoader scheduleDeferredSigpipeReassert];',
        '        });',
        '        method_setImplementation(installIntegrationsMethod, rtx5InstallIntegrationsImp);',
        '        gRtx5SentryInternalInstallIntegrationsGuarded = YES;',
        '      }',
        '    }',
        '  }',
        '}',
        '',
        '+ (int)interfaceTypeMaskForPath:(nw_path_t)path {',
        '  if (path == nil) {',
        '    return 0;',
        '  }',
        '  int mask = 0;',
        '  if (nw_path_uses_interface_type(path, nw_interface_type_wifi)) {',
        '    mask |= 1;',
        '  }',
        '  if (nw_path_uses_interface_type(path, nw_interface_type_cellular)) {',
        '    mask |= 2;',
        '  }',
        '  if (nw_path_uses_interface_type(path, nw_interface_type_wired)) {',
        '    mask |= 4;',
        '  }',
        '  return mask;',
        '}',
        '',
        '+ (void)startNetworkPathMonitorIfNeeded {',
        '  static dispatch_once_t monitorOnce;',
        '  dispatch_once(&monitorOnce, ^{',
        '    nw_path_monitor_t monitor = nw_path_monitor_create();',
        '    if (monitor == nil) {',
        '      return;',
        '    }',
        '    gRtx5PathMonitor = monitor;',
        '    nw_path_monitor_set_update_handler(monitor, ^(nw_path_t _Nonnull path) {',
        '      nw_path_status_t status = nw_path_get_status(path);',
        '      int ifaceMask = [self interfaceTypeMaskForPath:path];',
        '      if (!gRtx5HasInitialPath) {',
        '        gRtx5HasInitialPath = YES;',
        '        gRtx5LastPathStatus = status;',
        '        gRtx5LastInterfaceMask = ifaceMask;',
        '        return;',
        '      }',
        '      BOOL changed = (status != gRtx5LastPathStatus) || (ifaceMask != gRtx5LastInterfaceMask);',
        '      gRtx5LastPathStatus = status;',
        '      gRtx5LastInterfaceMask = ifaceMask;',
        '      if (!changed || status != nw_path_status_satisfied) {',
        '        return;',
        '      }',
        '      if (gRtx5AppInBackground) {',
        '        return;',
        '      }',
        '      CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();',
        '      if (gRtx5LastNetNotifyAt > 0.0 && (now - gRtx5LastNetNotifyAt) < 1.0) {',
        '        return;',
        '      }',
        '      gRtx5LastNetNotifyAt = now;',
        '      signal(SIGPIPE, SIG_IGN);',
        '      rtx5IgnoreSigpipe();',
        '      Rtx5NotifyMobileNetworkChanged();',
        '    });',
        '    nw_path_monitor_set_queue(monitor, [self lifecycleQueue]);',
        '    nw_path_monitor_start(monitor);',
        '  });',
        '}',
        '',
        '+ (void)configureAmbientAudioSession {',
        '  // Keep the app audio session in Ambient + MixWithOthers so iOS strictly',
        '  // obeys the physical Ring/Silent switch and never pauses background music.',
        '  @try {',
        '    AVAudioSession *session = [AVAudioSession sharedInstance];',
        '    NSError *err = nil;',
        '    [session setCategory:AVAudioSessionCategoryAmbient',
        '             withOptions:AVAudioSessionCategoryOptionMixWithOthers',
        '                   error:&err];',
        '  } @catch (__unused NSException *ex) {',
        '  }',
        '}',
        '',
        '+ (void)configureAmbientAudioSessionAsync {',
        '  // Dispatch AVAudioSession CoreAudio Mach IPC off Thread #0 so foreground resume',
        '  // and cold launch never stall on mach_msg2_trap waiting for mediaserverd.',
        '  dispatch_queue_t targetQueue = nil;',
        '#if RTX5_HAS_RCT_BRIDGE_MODULE',
        '  targetQueue = [Rtx5DeviceAudio audioQueue];',
        '#else',
        '  targetQueue = [self lifecycleQueue];',
        '#endif',
        '  dispatch_async(targetQueue, ^{',
        '    [self configureAmbientAudioSession];',
        '  });',
        '}',
        '',
        '+ (BOOL)startBridgeOnceIfNeeded {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  rtx5IgnoreSigpipe();',
        '  [self configureURLSessionConcurrency];',
        '  [self configureWebSocketDelegateQueue];',
        '  [self installSentrySigpipeGuard];',
        '  static dispatch_once_t startOnce;',
        '  __block BOOL didColdStart = NO;',
        '  dispatch_once(&startOnce, ^{',
        '    didColdStart = YES;',
        '    [self configureAmbientAudioSessionAsync];',
        '    NSString *docsDir = [self bridgeDataDir];',
        '    Rtx5StartMobileBridge([docsDir UTF8String]);',
        '    [self startNetworkPathMonitorIfNeeded];',
        '    // Re-assert SIG_IGN after deferred Frame-0 JS SDK init (RNSentry.initNativeSdk',
        '    // installs SentryCrashMonitor_Signal right after Frame 0 paints) so the initial',
        '    // foreground session never runs with an unignored SIGPIPE handler (`RTX5-MOBILE-D`).',
        '    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), [self lifecycleQueue], ^{',
        '      signal(SIGPIPE, SIG_IGN);',
        '      rtx5IgnoreSigpipe();',
        '    });',
        '    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(4.0 * NSEC_PER_SEC)), [self lifecycleQueue], ^{',
        '      signal(SIGPIPE, SIG_IGN);',
        '      rtx5IgnoreSigpipe();',
        '    });',
        '    // Poll local listener readiness on the serial lifecycle queue instead of',
        '    // sleeping up to 2.0s on the UIKit Main Thread during app launch.',
        '    dispatch_async([self lifecycleQueue], ^{',
        '      CFAbsoluteTime deadline = CFAbsoluteTimeGetCurrent() + 2.0;',
        '      while (CFAbsoluteTimeGetCurrent() < deadline) {',
        '        if ([self isLocalBridgeListening]) {',
        '          NSLog(@"[RTX5TCP] iOS in-process bridge ready on 127.0.0.1:18404");',
        '          return;',
        '        }',
        '        usleep(15000);',
        '      }',
        '      NSLog(@"[RTX5TCP] iOS bridge started in-process (continuing launch)");',
        '    });',
        '  });',
        '  return didColdStart;',
        '}',
        '',
        '+ (nullable id)ensureBridgeReady {',
        '  BOOL didColdStart = [self startBridgeOnceIfNeeded];',
        '  if (!didColdStart) {',
        '    NSString *docsDir = [self bridgeDataDir];',
        '    dispatch_async([self lifecycleQueue], ^{',
        '      if (![self isLocalBridgeListening]) {',
        '        Rtx5EnsureMobileBridgeActive([docsDir UTF8String]);',
        '      }',
        '    });',
        '  }',
        '  return nil;',
        '}',
        '',
        '+ (void)handleBackgroundSuspend {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  rtx5IgnoreSigpipe();',
        '#if RTX5_HAS_RCT_BRIDGE_MODULE',
        '  [Rtx5DeviceAudio releaseIdlePlayers];',
        '#endif',
        '  UIApplication *app = [UIApplication sharedApplication];',
        '  __block UIBackgroundTaskIdentifier bgTask = UIBackgroundTaskInvalid;',
        '  void (^finishBgTaskOnMain)(void) = ^{',
        '    dispatch_async(dispatch_get_main_queue(), ^{',
        '      if (bgTask != UIBackgroundTaskInvalid) {',
        '        UIBackgroundTaskIdentifier taskToEnd = bgTask;',
        '        bgTask = UIBackgroundTaskInvalid;',
        '        [app endBackgroundTask:taskToEnd];',
        '      }',
        '    });',
        '  };',
        '  bgTask = [app beginBackgroundTaskWithName:@"Rtx5BridgeSuspend" expirationHandler:^{',
        '    finishBgTaskOnMain();',
        '  }];',
        '  dispatch_async([self lifecycleQueue], ^{',
        '    rtx5IgnoreSigpipe();',
        '    signal(SIGPIPE, SIG_IGN);',
        '    if (gRtx5AppInBackground) {',
        '      finishBgTaskOnMain();',
        '      return;',
        '    }',
        '    gRtx5AppInBackground = YES;',
        '    Rtx5SuspendMobileBridge();',
        '    rtx5IgnoreSigpipe();',
        '    signal(SIGPIPE, SIG_IGN);',
        '    finishBgTaskOnMain();',
        '  });',
        '}',
        '',
        '+ (void)handleMemoryWarning {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  rtx5IgnoreSigpipe();',
        '#if RTX5_HAS_RCT_BRIDGE_MODULE',
        '  [Rtx5DeviceAudio releaseIdlePlayers];',
        '#endif',
        '  dispatch_async([self lifecycleQueue], ^{',
        '    Rtx5TrimMobileBridgeMemory();',
        '  });',
        '}',
        '',
        '+ (void)handleForegroundResume {',
        '  signal(SIGPIPE, SIG_IGN);',
        '  rtx5IgnoreSigpipe();',
        '  [self installSentrySigpipeGuard];',
        '  BOOL didColdStart = [self startBridgeOnceIfNeeded];',
        '  if (!didColdStart) {',
        '    [self configureAmbientAudioSessionAsync];',
        '  }',
        '  dispatch_async([self lifecycleQueue], ^{',
        '    gRtx5AppInBackground = NO;',
        '    if (!didColdStart) {',
        '      NSString *docsDir = [self bridgeDataDir];',
        '      Rtx5EnsureMobileBridgeActive([docsDir UTF8String]);',
        '    }',
        '  });',
        '}',
        '',
        '@end',
        '',
        '#if RTX5_HAS_RCT_BRIDGE_MODULE',
        '@interface Rtx5BridgeCapabilities : NSObject <RCTBridgeModule>',
        '@end',
        '',
        '@implementation Rtx5BridgeCapabilities',
        '',
        'RCT_EXPORT_MODULE();',
        '',
        '+ (BOOL)requiresMainQueueSetup {',
        '  return NO;',
        '}',
        '',
        '- (NSDictionary *)constantsToExport {',
        '  return @{',
        '    @"sigpipeGuard": @YES,',
        '    @"backgroundSuspend": @YES,',
        '    @"bridgeContractVersion": @2,',
        '    @"workletsTeardownSafe": @YES,',
        '    @"physicalMemoryBytes": @((double)[NSProcessInfo processInfo].physicalMemory),',
        '  };',
        '}',
        '',
        '@end',
        '',
        'typedef struct {',
        '  double freqHz;',
        '  double startSec;',
        '  double durationSec;',
        '  double gain;',
        '  double decayRate;',
        '  double harmonic2;',
        '  double harmonic3;',
        '} Rtx5TradeSoundNoteSpec;',
        '',
        'typedef struct {',
        '  double totalDurationSec;',
        '  double targetPeak;',
        '  size_t noteCount;',
        '  Rtx5TradeSoundNoteSpec notes[3];',
        '} Rtx5TradeSoundRecipe;',
        '',
        'static const uint32_t kRtx5TradeSoundSampleRate = 22050;',
        'static const int64_t kRtx5TradeAudioIdleReleaseMs = 15000;',
        '',
        'static void rtx5WriteU16LE(uint8_t *dst, uint16_t val) {',
        '  dst[0] = (uint8_t)(val & 0xFFu);',
        '  dst[1] = (uint8_t)((val >> 8) & 0xFFu);',
        '}',
        '',
        'static void rtx5WriteU32LE(uint8_t *dst, uint32_t val) {',
        '  dst[0] = (uint8_t)(val & 0xFFu);',
        '  dst[1] = (uint8_t)((val >> 8) & 0xFFu);',
        '  dst[2] = (uint8_t)((val >> 16) & 0xFFu);',
        '  dst[3] = (uint8_t)((val >> 24) & 0xFFu);',
        '}',
        '',
        'static void rtx5WriteI16LE(uint8_t *dst, int16_t val) {',
        '  rtx5WriteU16LE(dst, (uint16_t)val);',
        '}',
        '',
        'static Rtx5TradeSoundRecipe rtx5RecipeForKind(NSString *kind) {',
        '  if ([kind isEqualToString:@"sell"]) {',
        '    Rtx5TradeSoundRecipe r = {',
        '      0.30, 0.84, 2,',
        '      {',
        '        { 880.00, 0.000, 0.165, 0.90, 17.5, 0.25, 0.09 },',
        '        { 659.25, 0.072, 0.228, 1.00, 13.0, 0.24, 0.08 },',
        '        { 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0 }',
        '      }',
        '    };',
        '    return r;',
        '  }',
        '  if ([kind isEqualToString:@"close"]) {',
        '    Rtx5TradeSoundRecipe r = {',
        '      0.38, 0.85, 3,',
        '      {',
        '        { 659.25, 0.000, 0.145, 0.78, 19.0, 0.24, 0.08 },',
        '        { 880.00, 0.056, 0.175, 0.88, 16.5, 0.26, 0.10 },',
        '        { 1318.51, 0.112, 0.268, 1.00, 11.5, 0.30, 0.12 }',
        '      }',
        '    };',
        '    return r;',
        '  }',
        '  Rtx5TradeSoundRecipe r = {',
        '    0.30, 0.84, 2,',
        '    {',
        '      { 698.46, 0.000, 0.165, 0.88, 17.5, 0.26, 0.09 },',
        '      { 1046.50, 0.072, 0.228, 1.00, 13.5, 0.28, 0.11 },',
        '      { 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0 }',
        '    }',
        '  };',
        '  return r;',
        '}',
        '',
        'static NSData * _Nullable rtx5SynthesizeTradeSoundWavData(NSString *kind) {',
        '  Rtx5TradeSoundRecipe recipe = rtx5RecipeForKind(kind);',
        '  double sr = (double)kRtx5TradeSoundSampleRate;',
        '  long roundedSamples = llround(recipe.totalDurationSec * sr);',
        '  size_t totalSamples = roundedSamples > 1 ? (size_t)roundedSamples : 1;',
        '  double *raw = (double *)calloc(totalSamples, sizeof(double));',
        '  if (raw == NULL) {',
        '    return nil;',
        '  }',
        '  const double attackSec = 0.0045;',
        '  const double tailFadeSec = 0.014;',
        '  const double twoPi = 2.0 * M_PI;',
        '  for (size_t n = 0; n < recipe.noteCount; n += 1) {',
        '    Rtx5TradeSoundNoteSpec note = recipe.notes[n];',
        '    long startIdx = (long)floor(note.startSec * sr);',
        '    long endIdx = (long)ceil((note.startSec + note.durationSec) * sr);',
        '    size_t startSample = startIdx > 0 ? (size_t)startIdx : 0;',
        '    size_t endSample = (endIdx > 0 && (size_t)endIdx < totalSamples) ? (size_t)endIdx : totalSamples;',
        '    for (size_t i = startSample; i < endSample; i += 1) {',
        '      double localT = (double)(i - startSample) / sr;',
        '      double remainT = note.durationSec - localT;',
        '      if (localT < 0.0 || remainT <= 0.0) {',
        '        continue;',
        '      }',
        '      double attackEnv = localT < attackSec ? (0.5 - 0.5 * cos((M_PI * localT) / attackSec)) : 1.0;',
        '      double releaseEnv = remainT < tailFadeSec ? (0.5 - 0.5 * cos((M_PI * remainT) / tailFadeSec)) : 1.0;',
        '      double decayEnv = exp(-localT * note.decayRate);',
        '      double h2Decay = exp(-localT * (note.decayRate * 1.65));',
        '      double h3Decay = exp(-localT * (note.decayRate * 2.8));',
        '      double phase = twoPi * note.freqHz * localT;',
        '      double tone =',
        '        sin(phase) * decayEnv +',
        '        sin(phase * 2.0) * note.harmonic2 * h2Decay +',
        '        sin(phase * 3.0) * note.harmonic3 * h3Decay;',
        '      raw[i] += tone * attackEnv * releaseEnv * note.gain;',
        '    }',
        '  }',
        '  double peak = 0.0;',
        '  for (size_t i = 0; i < totalSamples; i += 1) {',
        '    double av = fabs(raw[i]);',
        '    if (av > peak) {',
        '      peak = av;',
        '    }',
        '  }',
        '  double scale = peak > 1e-6 ? (recipe.targetPeak / peak) : 0.0;',
        '  uint32_t dataSize = (uint32_t)(totalSamples * sizeof(int16_t));',
        '  NSMutableData *wav = [NSMutableData dataWithLength:(NSUInteger)(44u + dataSize)];',
        '  if (!wav) {',
        '    free(raw);',
        '    return nil;',
        '  }',
        '  uint8_t *bytes = (uint8_t *)[wav mutableBytes];',
        '  memcpy(bytes + 0, "RIFF", 4);',
        '  rtx5WriteU32LE(bytes + 4, 36u + dataSize);',
        '  memcpy(bytes + 8, "WAVE", 4);',
        '  memcpy(bytes + 12, "fmt ", 4);',
        '  rtx5WriteU32LE(bytes + 16, 16u);',
        '  rtx5WriteU16LE(bytes + 20, 1u);',
        '  rtx5WriteU16LE(bytes + 22, 1u);',
        '  rtx5WriteU32LE(bytes + 24, kRtx5TradeSoundSampleRate);',
        '  rtx5WriteU32LE(bytes + 28, kRtx5TradeSoundSampleRate * 2u);',
        '  rtx5WriteU16LE(bytes + 32, 2u);',
        '  rtx5WriteU16LE(bytes + 34, 16u);',
        '  memcpy(bytes + 36, "data", 4);',
        '  rtx5WriteU32LE(bytes + 40, dataSize);',
        '  for (size_t i = 0; i < totalSamples; i += 1) {',
        '    double scaled = raw[i] * scale;',
        '    if (scaled > 0.98) scaled = 0.98;',
        '    if (scaled < -0.98) scaled = -0.98;',
        '    long sampleVal = llround(scaled * 32767.0);',
        '    if (sampleVal > 32767) sampleVal = 32767;',
        '    if (sampleVal < -32768) sampleVal = -32768;',
        '    rtx5WriteI16LE(bytes + 44u + i * 2u, (int16_t)sampleVal);',
        '  }',
        '  free(raw);',
        '  return wav;',
        '}',
        '',
        'static NSMutableDictionary<NSString *, NSData *> *gRtx5TradeWavCache = nil;',
        'static NSMutableDictionary<NSString *, AVAudioPlayer *> *gRtx5TradePlayerPool = nil;',
        'static uint64_t gRtx5TradeAudioIdleGen = 0;',
        '',
        '@implementation Rtx5DeviceAudio',
        '',
        'RCT_EXPORT_MODULE();',
        '',
        '+ (BOOL)requiresMainQueueSetup {',
        '  return NO;',
        '}',
        '',
        '+ (dispatch_queue_t)audioQueue {',
        '  static dispatch_queue_t queue = nil;',
        '  static dispatch_once_t onceToken;',
        '  dispatch_once(&onceToken, ^{',
        '    dispatch_queue_attr_t attr = dispatch_queue_attr_make_with_qos_class(',
        '      DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INITIATED, 0);',
        '    queue = dispatch_queue_create("com.rtx5.trade.audio", attr);',
        '  });',
        '  return queue;',
        '}',
        '',
        '+ (void)releaseIdlePlayers {',
        '  dispatch_async([self audioQueue], ^{',
        '    gRtx5TradeAudioIdleGen += 1;',
        '    if (gRtx5TradePlayerPool.count == 0) {',
        '      return;',
        '    }',
        '    for (AVAudioPlayer *player in [gRtx5TradePlayerPool allValues]) {',
        '      @try {',
        '        if (player.isPlaying) {',
        '          [player stop];',
        '        }',
        '      } @catch (__unused NSException *ex) {',
        '      }',
        '    }',
        '    [gRtx5TradePlayerPool removeAllObjects];',
        '  });',
        '}',
        '',
        'RCT_EXPORT_METHOD(playTradeSound:(nullable NSString *)kind) {',
        '  NSString *normalizedKind = @"buy";',
        '  if ([kind isKindOfClass:[NSString class]]) {',
        '    if ([kind isEqualToString:@"sell"]) {',
        '      normalizedKind = @"sell";',
        '    } else if ([kind isEqualToString:@"close"]) {',
        '      normalizedKind = @"close";',
        '    }',
        '  }',
        '  dispatch_queue_t queue = [Rtx5DeviceAudio audioQueue];',
        '  dispatch_async(queue, ^{',
        '    @try {',
        '      [Rtx5BinaryTcpBridgeLoader configureAmbientAudioSession];',
        '      if (!gRtx5TradeWavCache) {',
        '        gRtx5TradeWavCache = [NSMutableDictionary dictionaryWithCapacity:3];',
        '      }',
        '      if (!gRtx5TradePlayerPool) {',
        '        gRtx5TradePlayerPool = [NSMutableDictionary dictionaryWithCapacity:3];',
        '      }',
        '      NSData *wavData = gRtx5TradeWavCache[normalizedKind];',
        '      if (!wavData) {',
        '        wavData = rtx5SynthesizeTradeSoundWavData(normalizedKind);',
        '        if (wavData) {',
        '          gRtx5TradeWavCache[normalizedKind] = wavData;',
        '        }',
        '      }',
        '      if (!wavData) {',
        '        return;',
        '      }',
        '      AVAudioPlayer *player = gRtx5TradePlayerPool[normalizedKind];',
        '      if (!player) {',
        '        NSError *err = nil;',
        '        player = [[AVAudioPlayer alloc] initWithData:wavData fileTypeHint:AVFileTypeWAVE error:&err];',
        '        if (player && !err) {',
        '          player.volume = 0.95f;',
        '          [player prepareToPlay];',
        '          gRtx5TradePlayerPool[normalizedKind] = player;',
        '        } else {',
        '          player = nil;',
        '        }',
        '      }',
        '      if (!player) {',
        '        return;',
        '      }',
        '      if (player.isPlaying) {',
        '        [player stop];',
        '      }',
        '      player.currentTime = 0.0;',
        '      BOOL played = [player play];',
        '      if (!played) {',
        '        [gRtx5TradePlayerPool removeObjectForKey:normalizedKind];',
        '        NSError *retryErr = nil;',
        '        AVAudioPlayer *freshPlayer = [[AVAudioPlayer alloc] initWithData:wavData fileTypeHint:AVFileTypeWAVE error:&retryErr];',
        '        if (freshPlayer && !retryErr) {',
        '          freshPlayer.volume = 0.95f;',
        '          [freshPlayer prepareToPlay];',
        '          played = [freshPlayer play];',
        '          if (played) {',
        '            gRtx5TradePlayerPool[normalizedKind] = freshPlayer;',
        '          }',
        '        }',
        '      }',
        '      if (played) {',
        '        uint64_t scheduledGen = ++gRtx5TradeAudioIdleGen;',
        '        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, kRtx5TradeAudioIdleReleaseMs * NSEC_PER_MSEC), queue, ^{',
        '          if (scheduledGen != gRtx5TradeAudioIdleGen || gRtx5TradePlayerPool.count == 0) {',
        '            return;',
        '          }',
        '          for (AVAudioPlayer *idlePlayer in [gRtx5TradePlayerPool allValues]) {',
        '            @try {',
        '              if (idlePlayer.isPlaying) {',
        '                [idlePlayer stop];',
        '              }',
        '            } @catch (__unused NSException *ex) {',
        '            }',
        '          }',
        '          [gRtx5TradePlayerPool removeAllObjects];',
        '        });',
        '      }',
        '    } @catch (__unused NSException *ex) {',
        '    }',
        '  });',
        '}',
        '',
        '@end',
        '#endif',
        '',
      ].join('\n');
      fs.writeFileSync(objcLoaderPath, objcLoaderContent, 'utf8');

      const podspecPath = path.join(podDir, 'Rtx5BinaryTcpBridge.podspec');
      const podspecContent = [
        'Pod::Spec.new do |s|',
        '  s.name         = "Rtx5BinaryTcpBridge"',
        '  s.version      = "1.1.0"',
        '  s.summary      = "RTX5 Native Encrypted Binary TCP Bridge for iOS"',
        '  s.homepage     = "https://rtx5.app"',
        '  s.license      = { :type => "Proprietary" }',
        '  s.authors      = { "RTX5" => "support@rtx5.app" }',
        '  s.platforms    = { :ios => "16.4" }',
        '  s.source       = { :path => "." }',
        '  s.source_files = "Rtx5BinaryTcpBridgeLoader.m"',
        '  s.vendored_libraries = "librtx5tcp.a"',
        '  s.dependency   "React-Core"',
        '  s.frameworks   = "Foundation", "CoreFoundation", "AVFoundation", "Security", "UIKit", "Network"',
        '  s.user_target_xcconfig = {',
        '    "OTHER_LDFLAGS" => "$(inherited) -ObjC -Wl,-u,_Rtx5StartMobileBridge -Wl,-u,_Rtx5EnsureMobileBridgeActive -Wl,-u,_Rtx5SuspendMobileBridge -Wl,-u,_Rtx5TrimMobileBridgeMemory -Wl,-u,_Rtx5NotifyMobileNetworkChanged -Wl,-u,_OBJC_CLASS_$_Rtx5BinaryTcpBridgeLoader -Wl,-u,_OBJC_CLASS_$_Rtx5BridgeCapabilities -Wl,-u,_OBJC_CLASS_$_Rtx5DeviceAudio"',
        '  }',
        'end',
        '',
      ].join('\n');
      fs.writeFileSync(podspecPath, podspecContent, 'utf8');

      const podfilePath = path.join(platformProjectRoot, 'Podfile');
      if (fs.existsSync(podfilePath)) {
        let podfile = fs.readFileSync(podfilePath, 'utf8');
        if (!podfile.includes('Rtx5BinaryTcpBridge')) {
          const prebuildHook = [
            `# ${BRIDGE_MARKER}`,
            'system("bash", File.join(__dir__, "Rtx5BinaryTcpBridge", "build-ios-bridge.sh")) or raise "Failed to build librtx5tcp.a for iOS"',
            '',
          ].join('\n');
          podfile = prebuildHook + podfile.replace(
            /use_expo_modules!/,
            `pod 'Rtx5BinaryTcpBridge', :path => './Rtx5BinaryTcpBridge'\n  use_expo_modules!`,
          );
          fs.writeFileSync(podfilePath, podfile, 'utf8');
        }
      }

      return modConfig;
    },
  ]);
}

module.exports = function withRtx5BinaryTcpBridge(config) {
  config = withBridgeManifestAttributes(config);
  config = withBridgeJniLibsCopy(config);
  config = withBridgeMainApplicationLauncher(config);
  config = withBridgeMainActivityWebViewLifecycle(config);
  config = withWindowsShortCxxPath(config);
  config = withIosAppDelegateBridgeLauncher(config);
  config = withIosBinaryTcpBridge(config);
  return config;
};
