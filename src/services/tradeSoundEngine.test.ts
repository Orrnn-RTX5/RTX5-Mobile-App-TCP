import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import {
  TRADE_SOUND_RECIPES,
  TRADE_SOUND_SAMPLE_RATE,
  TRADE_SOUND_WEBVIEW_HTML,
  buildTradeSoundDataUri,
  buildTradeSoundWavBytes,
  synthesizeTradeSoundFloatSamples,
  type TradeSoundKind,
} from './tradeSoundWav';
import {
  beginTradeSoundBatch,
  flushPendingTradeSounds,
  isDeviceSilent,
  isTradeSoundsEnabled,
  playTradeSound,
  registerTradeSoundNativeHost,
  resetTradeSoundEngineForTests,
  setDeviceSilent,
  setDeviceSilentResolver,
  setTradeSoundsEnabled,
  subscribeTradeSoundWakeup,
  wasTradeSoundRecentlyPlayed,
} from './tradeSoundEngine';
import { translate } from '../i18n/translations';
import type { LanguageCode } from '../state/userPreferences/types';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('Buy, Sell, and Close trade sounds synthesize valid, click-free, distinct 44.1kHz 16-bit PCM WAVs', () => {
  const kinds: readonly TradeSoundKind[] = ['buy', 'sell', 'close'];
  const uris = new Map<TradeSoundKind, string>();

  // Musical direction & rhythm verification:
  // Buy rises (2 notes), Sell falls (2 notes), Close ascends 3-note settlement chime.
  assert.equal(TRADE_SOUND_RECIPES.buy.notes.length, 2);
  assert.ok(TRADE_SOUND_RECIPES.buy.notes[1].freqHz > TRADE_SOUND_RECIPES.buy.notes[0].freqHz);
  assert.equal(TRADE_SOUND_RECIPES.sell.notes.length, 2);
  assert.ok(TRADE_SOUND_RECIPES.sell.notes[1].freqHz < TRADE_SOUND_RECIPES.sell.notes[0].freqHz);
  assert.equal(TRADE_SOUND_RECIPES.close.notes.length, 3);
  assert.ok(
    TRADE_SOUND_RECIPES.close.notes[0].freqHz < TRADE_SOUND_RECIPES.close.notes[1].freqHz &&
    TRADE_SOUND_RECIPES.close.notes[1].freqHz < TRADE_SOUND_RECIPES.close.notes[2].freqHz,
  );

  for (const kind of kinds) {
    const floats = synthesizeTradeSoundFloatSamples(kind);
    assert.ok(floats.length > 10_000, `${kind} should be >200 ms at 44.1 kHz`);

    // Zero click at edges, no NaN/Inf, no clipping, strong audible RMS.
    assert.equal(floats[0], 0, `${kind} must start cleanly at 0`);
    assert.ok(Math.abs(floats[floats.length - 1]) < 0.01, `${kind} must fade cleanly near 0`);

    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < floats.length; i += 1) {
      const s = floats[i];
      assert.ok(Number.isFinite(s), `${kind} sample ${i} must be finite`);
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / floats.length);
    assert.ok(peak >= 0.75 && peak <= 0.98, `${kind} peak ${peak} must be loud & unclipped`);
    assert.ok(rms >= 0.12, `${kind} RMS ${rms} must be clearly audible on phone speakers`);

    // Valid 44-byte RIFF/WAVE PCM header.
    const wav = buildTradeSoundWavBytes(kind);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
    assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
    assert.equal(String.fromCharCode(...wav.slice(12, 16)), 'fmt ');
    assert.equal(String.fromCharCode(...wav.slice(36, 40)), 'data');
    assert.equal(view.getUint16(20, true), 1); // PCM
    assert.equal(view.getUint16(22, true), 1); // Mono
    assert.equal(view.getUint32(24, true), TRADE_SOUND_SAMPLE_RATE);
    assert.equal(view.getUint16(34, true), 16); // 16-bit
    assert.equal(view.getUint32(40, true), floats.length * 2);
    assert.equal(wav.byteLength, 44 + floats.length * 2);

    const uri = buildTradeSoundDataUri(kind);
    assert.ok(uri.startsWith('data:audio/wav;base64,UklGR'));
    uris.set(kind, uri);
  }

  // All 3 waveforms are strictly distinct.
  assert.notEqual(uris.get('buy'), uris.get('sell'));
  assert.notEqual(uris.get('buy'), uris.get('close'));
  assert.notEqual(uris.get('sell'), uris.get('close'));
});

test('TRADE_SOUND_WEBVIEW_HTML is pure ASCII, compiles cleanly, and supports both Web Audio and iOS suspended fallback', () => {
  assert.equal(/[^\x00-\x7F]/.test(TRADE_SOUND_WEBVIEW_HTML), false, 'HTML must remain pure 1-byte ASCII in Hermes');

  const scripts = [...TRADE_SOUND_WEBVIEW_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new vm.Script(scripts[0][1], { filename: 'tradeSoundWebView.js' }));

  const postedMessages: string[] = [];
  const webAudioStarts: number[] = [];
  const htmlAudioPlays: string[] = [];
  let ctxState: 'running' | 'suspended' = 'suspended';
  let resumeCalls = 0;

  class MockAudioContext {
    get state() {
      return ctxState;
    }
    destination = {};
    createBuffer(_ch: number, len: number) {
      const data = new Float32Array(len);
      return { getChannelData: () => data, length: len };
    }
    createBufferSource() {
      return {
        buffer: null as unknown,
        connect: () => {},
        start: (when: number) => {
          webAudioStarts.push(when);
        },
      };
    }
    createGain() {
      return { gain: { value: 1 }, connect: () => {} };
    }
    resume() {
      resumeCalls += 1;
      ctxState = 'running';
      return Promise.resolve();
    }
  }

  const sandbox: Record<string, any> = {
    Math,
    Float32Array,
    ArrayBuffer,
    Uint8Array,
    DataView,
    String,
    btoa: (bin: string) => Buffer.from(bin, 'binary').toString('base64'),
    document: {
      readyState: 'complete',
      createElement: (tag: string) => {
        assert.equal(tag, 'audio');
        const el: Record<string, any> = {
          src: '',
          preload: '',
          volume: 1,
          currentTime: 0,
          setAttribute: () => {},
          load: () => {},
          pause: () => {},
          play: () => {
            htmlAudioPlays.push(el.src.slice(0, 32));
            return Promise.resolve();
          },
        };
        return el;
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.navigator = { audioSession: { type: 'playback' } };
  sandbox.AudioContext = MockAudioContext;
  sandbox.ReactNativeWebView = {
    postMessage: (msg: string) => postedMessages.push(msg),
  };

  vm.runInNewContext(scripts[0][1], sandbox);

  assert.deepEqual(postedMessages, ['SOUND_READY']);
  assert.equal(sandbox.navigator.audioSession.type, 'ambient', 'init must force iOS ambient audio session so silent switch is respected');
  assert.equal(typeof sandbox.__rtx5PlayTradeSound, 'function');
  assert.equal(typeof sandbox.__rtx5ResumeAudio, 'function');

  // Even if external playback switched audioSession to playback, trade play resets it to ambient.
  sandbox.navigator.audioSession.type = 'playback';
  // When Web Audio context is running (e.g. Android or resumed iOS), uses low-latency Web Audio.
  sandbox.__rtx5PlayTradeSound('buy');
  assert.equal(sandbox.navigator.audioSession.type, 'ambient');
  assert.equal(webAudioStarts.length, 1);
  assert.equal(htmlAudioPlays.length, 0);

  // When iOS WKWebView suspends/interrupts AudioContext, immediately plays via HTML5 <audio> WAV pool and resumes ctx.
  ctxState = 'suspended';
  const beforeResumes = resumeCalls;
  sandbox.__rtx5PlayTradeSound('sell');
  assert.equal(htmlAudioPlays.length, 1);
  assert.ok(htmlAudioPlays[0].startsWith('data:audio/wav;base64,UklGR'));
  assert.equal(resumeCalls, beforeResumes + 1);

  // Once resumed, next sound uses Web Audio cleanly.
  sandbox.__rtx5PlayTradeSound('close');
  assert.equal(webAudioStarts.length, 2);
});

test('tradeSoundEngine handles queueing, dedupe keys, bulk-close coalescing, and disable toggle', () => {
  resetTradeSoundEngineForTests();

  const played: TradeSoundKind[] = [];
  let wakeups = 0;
  let hostReady = false;

  const unsubWake = subscribeTradeSoundWakeup(() => {
    wakeups += 1;
  });

  try {
    const baseNow = Date.now();

    // 1. Trade occurs before hidden WebView finishes loading -> wakes host and queues.
    assert.equal(playTradeSound('buy', { dedupeKey: 'ord-1', triggerHaptic: false, nowMs: baseNow }), true);
    assert.equal(wakeups, 1);
    assert.equal(played.length, 0);

    // Duplicate dedupeKey within 2 s is suppressed.
    assert.equal(playTradeSound('buy', { dedupeKey: 'ord-1', triggerHaptic: false, nowMs: baseNow + 500 }), false);
    assert.equal(wasTradeSoundRecentlyPlayed(450, baseNow + 300), true);

    // Host finishes loading -> queued 'buy' flushes immediately.
    hostReady = true;
    const unreg = registerTradeSoundNativeHost({
      isReady: () => hostReady,
      play: (kind) => played.push(kind),
    });

    assert.equal(flushPendingTradeSounds(baseNow + 200), 0); // already flushed on registration
    assert.deepEqual(played, ['buy']);

    // 2. Distinct sell & buy >110 ms apart both play cleanly.
    assert.equal(playTradeSound('sell', { dedupeKey: 'ord-2', triggerHaptic: false, nowMs: baseNow + 600 }), true);
    assert.equal(playTradeSound('buy', { dedupeKey: 'ord-3', triggerHaptic: false, nowMs: baseNow + 750 }), true);
    assert.deepEqual(played, ['buy', 'sell', 'buy']);

    // 3. Bulk close of 5 tickets within 120 ms coalesces into 1 crisp 'close' chime.
    assert.equal(playTradeSound('close', { dedupeKey: 'cls-1', triggerHaptic: false, nowMs: baseNow + 1_000 }), true);
    assert.equal(playTradeSound('close', { dedupeKey: 'cls-2', triggerHaptic: false, nowMs: baseNow + 1_050 }), false);
    assert.equal(playTradeSound('close', { dedupeKey: 'cls-3', triggerHaptic: false, nowMs: baseNow + 1_120 }), false);
    assert.equal(playTradeSound('close', { dedupeKey: 'cls-4', triggerHaptic: false, nowMs: baseNow + 1_300 }), true);
    assert.deepEqual(played, ['buy', 'sell', 'buy', 'close', 'close']);

    // 4. Disable toggle silences playback cleanly.
    setTradeSoundsEnabled(false);
    assert.equal(isTradeSoundsEnabled(), false);
    assert.equal(playTradeSound('buy', { dedupeKey: 'ord-4', triggerHaptic: false, nowMs: baseNow + 3_000 }), false);
    assert.deepEqual(played, ['buy', 'sell', 'buy', 'close', 'close']);

    unreg();
  } finally {
    unsubWake();
    resetTradeSoundEngineForTests();
  }
});

test('TradeSoundHost and trade APIs enforce Android/iOS OTA safety, deferred mounting, and complete Buy/Sell/Close wiring', () => {
  const hostSource = readSource('src/ui/components/TradeSoundHost.tsx');
  const rootLayoutSource = readSource('app/_layout.tsx');
  const placeMarketSource = readSource('src/api/orders/placeMarketOrder.ts');
  const positionsSource = readSource('src/api/positions/index.ts');
  const closeBySource = readSource('src/api/positions/closeBy.ts');
  const hapticsSource = readSource('src/features/modify-position/utils/hapticsAndSound.ts');

  // WebView audio host keeps Android Fabric & RAM contracts intact.
  assert.match(hostSource, /mediaPlaybackRequiresUserAction=\{false\}/);
  assert.match(hostSource, /androidLayerType="none"/);
  assert.match(hostSource, /Platform\.OS === 'ios'[\s\S]*allowsInlineMediaPlayback: true[\s\S]*incognito: true/);
  assert.match(hostSource, /registerMemoryPressureListener\(/);
  assert.match(hostSource, /if \(Platform\.OS === 'web'\)/);

  // Mounted ONLY in DeferredRootRetainedHosts (never Frame-0 InnerLayout).
  const innerStart = rootLayoutSource.indexOf('const InnerLayout = memo(function InnerLayout()');
  const innerEnd = rootLayoutSource.indexOf('function DeferredHostsMountGate(', innerStart);
  const deferredStart = rootLayoutSource.indexOf('const DeferredRootRetainedHosts = memo(function DeferredRootRetainedHosts()');
  assert.doesNotMatch(rootLayoutSource.slice(innerStart, innerEnd), /<TradeSoundHost/);
  assert.match(rootLayoutSource.slice(deferredStart), /<TradeSoundHost \/>/);

  // Every Buy, Sell, and Close funnel invokes playTradeSound, and sequential bulk closes wrap in a single-chime batch.
  const bulkCloseSource = readSource('src/features/trade/bulkClose.ts');
  assert.match(placeMarketSource, /playTradeSound\(executedSide,/);
  assert.match(positionsSource, /playTradeSound\('close',/);
  assert.match(closeBySource, /playTradeSound\('close', \{ dedupeKey: `close-by:/);
  assert.match(closeBySource, /playTradeSound\('close', \{ dedupeKey: `close-by-multi:/);
  assert.match(closeBySource, /beginTradeSoundBatch\('close'\)/);
  assert.match(bulkCloseSource, /beginTradeSoundBatch\('close'\)/);
  assert.match(hapticsSource, /wasTradeSoundRecentlyPlayed\(450\)/);
});

test('beginTradeSoundBatch plays strictly 1 close sound across a multi-second sequential bulk close without blocking buy/sell or later closes', () => {
  resetTradeSoundEngineForTests();

  const played: TradeSoundKind[] = [];
  const unreg = registerTradeSoundNativeHost({
    isReady: () => true,
    play: (kind) => played.push(kind),
  });

  try {
    const baseNow = 100_000;
    const release = beginTradeSoundBatch('close');

    // Simulate 6 sequential closes arriving 500 ms apart (well beyond the 260 ms burst window).
    assert.equal(playTradeSound('close', { dedupeKey: 'bulk-1', triggerHaptic: false, nowMs: baseNow }), true);
    assert.equal(playTradeSound('close', { dedupeKey: 'bulk-2', triggerHaptic: false, nowMs: baseNow + 500 }), false);
    assert.equal(playTradeSound('close', { dedupeKey: 'bulk-3', triggerHaptic: false, nowMs: baseNow + 1_000 }), false);
    assert.equal(playTradeSound('close', { dedupeKey: 'bulk-4', triggerHaptic: false, nowMs: baseNow + 1_500 }), false);
    assert.equal(playTradeSound('close', { dedupeKey: 'bulk-5', triggerHaptic: false, nowMs: baseNow + 2_000 }), false);
    assert.equal(playTradeSound('close', { dedupeKey: 'bulk-6', triggerHaptic: false, nowMs: baseNow + 2_500 }), false);

    // Concurrent Buy/Sell confirmation during a Close batch still plays normally.
    assert.equal(playTradeSound('buy', { dedupeKey: 'ord-mid-batch', triggerHaptic: false, nowMs: baseNow + 1_600 }), true);

    assert.deepEqual(played, ['close', 'buy']);

    // Idempotent release re-enables subsequent single closes.
    release();
    release();

    assert.equal(playTradeSound('close', { dedupeKey: 'single-after-batch', triggerHaptic: false, nowMs: baseNow + 3_000 }), true);
    assert.deepEqual(played, ['close', 'buy', 'close']);
  } finally {
    unreg();
    resetTradeSoundEngineForTests();
  }
});

test('device silent mode and native resolver silence trade audio without altering user preference', () => {
  resetTradeSoundEngineForTests();

  const played: TradeSoundKind[] = [];
  let hostReady = false;
  let liveSilent = false;
  const unsubWake = subscribeTradeSoundWakeup(() => undefined);
  const unreg = registerTradeSoundNativeHost({
    isReady: () => hostReady,
    play: (kind) => played.push(kind),
  });

  try {
    const baseNow = 200_000;

    // Cached device silent flag blocks playback while preserving tradeSoundsEnabled === true.
    setDeviceSilent(true);
    assert.equal(isDeviceSilent(), true);
    assert.equal(isTradeSoundsEnabled(), true);
    assert.equal(playTradeSound('buy', { dedupeKey: 'silent-1', triggerHaptic: false, nowMs: baseNow }), false);

    // Queue a sound while audible, then flip device to silent before host becomes ready -> flush drops it.
    setDeviceSilent(false);
    assert.equal(playTradeSound('sell', { dedupeKey: 'silent-2', triggerHaptic: false, nowMs: baseNow + 200 }), true);
    setDeviceSilent(true);
    hostReady = true;
    assert.equal(flushPendingTradeSounds(baseNow + 300), 0);
    assert.deepEqual(played, []);

    // Live synchronous native resolver overrides cached state in real time.
    setDeviceSilent(false);
    setDeviceSilentResolver(() => liveSilent);
    liveSilent = true;
    assert.equal(isDeviceSilent(), true);
    assert.equal(playTradeSound('buy', { dedupeKey: 'silent-3', triggerHaptic: false, nowMs: baseNow + 1_000 }), false);

    // Exiting silent mode restores normal playback immediately.
    liveSilent = false;
    assert.equal(isDeviceSilent(), false);
    assert.equal(playTradeSound('buy', { dedupeKey: 'silent-4', triggerHaptic: false, nowMs: baseNow + 1_500 }), true);
    assert.deepEqual(played, ['buy']);
  } finally {
    unreg();
    unsubWake();
    resetTradeSoundEngineForTests();
  }
});

test('Chart 3-dot menu exposes persisted Trade Sound toggle (translated), and native silent safeguards are wired', () => {
  const nativeChart = readSource('src/features/chart/ChartScreen.native.tsx');
  const webChart = readSource('src/features/chart/ChartScreen.web.tsx');
  const hostSource = readSource('src/ui/components/TradeSoundHost.tsx');
  const prefsSource = readSource('src/state/userPreferences/store.ts');
  const hapticsSource = readSource('src/features/modify-position/utils/hapticsAndSound.ts');
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  const androidAudioKt = readSource('android/app/src/main/java/com/rtx5/app/Rtx5DeviceAudioModule.kt');
  const mainAppKt = readSource('android/app/src/main/java/com/rtx5/app/MainApplication.kt');

  // Chart 3-dot menu on native & web provides the Trade Sound on/off toggle.
  const moreStart = nativeChart.indexOf('const chartMoreActions = useMemo(');
  const moreEnd = nativeChart.indexOf('const chartScaleActions = useMemo(', moreStart);
  assert.ok(moreStart > 0 && moreEnd > moreStart);
  const moreSlice = nativeChart.slice(moreStart, moreEnd);
  assert.match(moreSlice, /label: t\(tradeSoundsEnabled \? 'Mute Trade Sound' : 'Enable Trade Sound'\)/);
  assert.match(moreSlice, /onPress: \(\) => setTradeSoundsEnabled\(!tradeSoundsEnabled\)/);
  assert.match(webChart, /tradeSoundsEnabled \? 'Mute Trade Sound' : 'Enable Trade Sound'/);

  // Preference persists and syncs immediately on set and hydration.
  assert.match(prefsSource, /tradeSoundsEnabled: asBoolean\(state\.tradeSoundsEnabled, true\)/);
  assert.match(prefsSource, /syncTradeSoundsEnabled\(state\?\.tradeSoundsEnabled \?\? true\)/);
  assert.match(hapticsSource, /if \(!isTradeSoundsEnabled\(\) \|\| isDeviceSilent\(\)\)/);

  // iOS ambient silent-switch respect + Android optional native silent bridge wiring.
  assert.match(hostSource, /ignoreSilentHardwareSwitch: false/);
  assert.match(hostSource, /Rtx5DeviceAudio/);
  assert.match(hostSource, /rtx5DeviceSilentChanged/);
  assert.match(hostSource, /setDeviceSilentResolver\(/);
  assert.match(androidAudioKt, /RINGER_MODE_NORMAL/);
  assert.match(androidAudioKt, /INTERRUPTION_FILTER_NONE/);
  assert.match(androidAudioKt, /isDeviceSilentSync/);
  assert.match(mainAppKt, /add\(Rtx5DeviceAudioPackage\(\)\)/);
  assert.match(bridgePlugin, /Rtx5DeviceAudioPackage\(\)/);
  assert.match(bridgePlugin, /AVAudioSessionCategoryAmbient/);

  // Translations exist for every supported non-English language.
  const languages: LanguageCode[] = [
    'en', 'es', 'pt', 'fr', 'de', 'it', 'ru', 'tr', 'ar', 'hi', 'bn', 'zh', 'ja', 'ko', 'id',
  ];
  for (const code of languages) {
    const mute = translate('Mute Trade Sound', code);
    const enable = translate('Enable Trade Sound', code);
    assert.ok(mute.trim().length > 0, `${code}: Mute Trade Sound`);
    assert.ok(enable.trim().length > 0, `${code}: Enable Trade Sound`);
    if (code !== 'en') {
      assert.notEqual(mute, 'Mute Trade Sound', `${code}: Mute Trade Sound must be translated`);
      assert.notEqual(enable, 'Enable Trade Sound', `${code}: Enable Trade Sound must be translated`);
    }
  }
});
