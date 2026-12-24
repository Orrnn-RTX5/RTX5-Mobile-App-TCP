// =============================================================================
// FILE: src/services/tradeSoundWav.ts
//
// Pure-TypeScript institutional trade execution sound synthesizer (44.1 kHz
// 16-bit mono PCM WAV + pure-ASCII WebView dual-engine HTML host).
//
// Three distinct, crisp, smartphone-speaker-tuned audio signatures:
//   - 'buy'   : Confident ascending 2-note fifth chime (F5 -> C6, ~290 ms)
//   - 'sell'  : Authoritative descending 2-note fourth chime (A5 -> E5, ~290 ms)
//   - 'close' : Crisp 3-note ascending settlement sparkle (E5 -> A5 -> E6, ~370 ms)
//
// Zero native dependencies — safe in Node unit tests, Web browsers, Android
// WebView, and iOS WKWebView over OTA on Play Store #102 & App Store #43.
// =============================================================================

export type TradeSoundKind = 'buy' | 'sell' | 'close';

export interface TradeSoundNoteSpec {
  /** Fundamental frequency in Hz (tuned to the 650-2600 Hz phone-speaker sweet spot). */
  readonly freqHz: number;
  /** Note onset offset in seconds from sound start. */
  readonly startSec: number;
  /** Active note duration in seconds. */
  readonly durationSec: number;
  /** Relative note gain before master peak normalization. */
  readonly gain: number;
  /** Exponential amplitude decay constant (higher = crisper marimba/bell decay). */
  readonly decayRate: number;
  /** Subtle 2nd harmonic mix (adds crystalline clarity on micro-speakers). */
  readonly harmonic2: number;
  /** Subtle 3rd harmonic transient ping mix (adds crisp tactile attack). */
  readonly harmonic3: number;
}

export interface TradeSoundRecipe {
  readonly kind: TradeSoundKind;
  readonly totalDurationSec: number;
  readonly targetPeak: number;
  readonly notes: readonly TradeSoundNoteSpec[];
}

export const TRADE_SOUND_SAMPLE_RATE = 44_100;

export const TRADE_SOUND_RECIPES: Readonly<Record<TradeSoundKind, TradeSoundRecipe>> = {
  // Ascending perfect fifth (F5 -> C6): bright, confident bullish confirmation.
  buy: {
    kind: 'buy',
    totalDurationSec: 0.30,
    targetPeak: 0.84,
    notes: [
      { freqHz: 698.46, startSec: 0.000, durationSec: 0.165, gain: 0.88, decayRate: 17.5, harmonic2: 0.26, harmonic3: 0.09 },
      { freqHz: 1046.50, startSec: 0.072, durationSec: 0.228, gain: 1.00, decayRate: 13.5, harmonic2: 0.28, harmonic3: 0.11 },
    ],
  },
  // Descending perfect fourth (A5 -> E5): decisive, clean sell execution (never harsh/buzzer-like).
  sell: {
    kind: 'sell',
    totalDurationSec: 0.30,
    targetPeak: 0.84,
    notes: [
      { freqHz: 880.00, startSec: 0.000, durationSec: 0.165, gain: 0.90, decayRate: 17.5, harmonic2: 0.25, harmonic3: 0.09 },
      { freqHz: 659.25, startSec: 0.072, durationSec: 0.228, gain: 1.00, decayRate: 13.0, harmonic2: 0.24, harmonic3: 0.08 },
    ],
  },
  // 3-note ascending octave settlement chime (E5 -> A5 -> E6): unmistakable "position closed".
  close: {
    kind: 'close',
    totalDurationSec: 0.38,
    targetPeak: 0.85,
    notes: [
      { freqHz: 659.25, startSec: 0.000, durationSec: 0.145, gain: 0.78, decayRate: 19.0, harmonic2: 0.24, harmonic3: 0.08 },
      { freqHz: 880.00, startSec: 0.056, durationSec: 0.175, gain: 0.88, decayRate: 16.5, harmonic2: 0.26, harmonic3: 0.10 },
      { freqHz: 1318.51, startSec: 0.112, durationSec: 0.268, gain: 1.00, decayRate: 11.5, harmonic2: 0.30, harmonic3: 0.12 },
    ],
  },
};

/**
 * Synthesizes normalized mono float samples in [-1, 1] with smooth cosine
 * attack/release ramps (zero DC clicks or pops) for the given trade sound.
 */
export function synthesizeTradeSoundFloatSamples(
  kind: TradeSoundKind,
  sampleRate = TRADE_SOUND_SAMPLE_RATE,
): Float32Array {
  const recipe = TRADE_SOUND_RECIPES[kind];
  const totalSamples = Math.max(1, Math.round(recipe.totalDurationSec * sampleRate));
  const raw = new Float32Array(totalSamples);
  const attackSec = 0.0045;
  const tailFadeSec = 0.014;
  const twoPi = Math.PI * 2;

  for (let n = 0; n < recipe.notes.length; n += 1) {
    const note = recipe.notes[n];
    const startSample = Math.max(0, Math.floor(note.startSec * sampleRate));
    const endSample = Math.min(totalSamples, Math.ceil((note.startSec + note.durationSec) * sampleRate));

    for (let i = startSample; i < endSample; i += 1) {
      const localT = (i - startSample) / sampleRate;
      const remainT = note.durationSec - localT;
      if (localT < 0 || remainT <= 0) continue;

      const attackEnv = localT < attackSec
        ? 0.5 - 0.5 * Math.cos((Math.PI * localT) / attackSec)
        : 1;
      const releaseEnv = remainT < tailFadeSec
        ? 0.5 - 0.5 * Math.cos((Math.PI * remainT) / tailFadeSec)
        : 1;
      const decayEnv = Math.exp(-localT * note.decayRate);
      const h2Decay = Math.exp(-localT * (note.decayRate * 1.65));
      const h3Decay = Math.exp(-localT * (note.decayRate * 2.8));

      const phase = twoPi * note.freqHz * localT;
      const tone =
        Math.sin(phase) * decayEnv +
        Math.sin(phase * 2) * note.harmonic2 * h2Decay +
        Math.sin(phase * 3) * note.harmonic3 * h3Decay;

      raw[i] += tone * attackEnv * releaseEnv * note.gain;
    }
  }

  let peak = 0;
  for (let i = 0; i < totalSamples; i += 1) {
    const abs = Math.abs(raw[i]);
    if (abs > peak) peak = abs;
  }

  const scale = peak > 1e-6 ? recipe.targetPeak / peak : 0;
  for (let i = 0; i < totalSamples; i += 1) {
    // Gentle soft clip prevents any inter-sample overshoot on mobile DACs.
    const scaled = raw[i] * scale;
    raw[i] = Math.max(-0.98, Math.min(0.98, scaled));
  }

  return raw;
}

/**
 * Synthesizes 16-bit signed PCM samples for the requested trade sound.
 */
export function synthesizeTradeSoundSamples(
  kind: TradeSoundKind,
  sampleRate = TRADE_SOUND_SAMPLE_RATE,
): Int16Array {
  const floats = synthesizeTradeSoundFloatSamples(kind, sampleRate);
  const pcm = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i += 1) {
    pcm[i] = Math.round(floats[i] * 32767);
  }
  return pcm;
}

/**
 * Packs a standard 44-byte RIFF/WAVE 16-bit mono PCM byte buffer.
 */
export function buildTradeSoundWavBytes(
  kind: TradeSoundKind,
  sampleRate = TRADE_SOUND_SAMPLE_RATE,
): Uint8Array {
  const pcm = synthesizeTradeSoundSamples(kind, sampleRate);
  const dataSize = pcm.length * 2;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      bytes[offset + i] = text.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < pcm.length; i += 1) {
    view.setInt16(44 + i * 2, pcm[i], true);
  }

  return bytes;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 63];
    out += BASE64_ALPHABET[(triple >> 12) & 63];
    out += has1 ? BASE64_ALPHABET[(triple >> 6) & 63] : '=';
    out += has2 ? BASE64_ALPHABET[triple & 63] : '=';
  }
  return out;
}

const cachedDataUris: Partial<Record<TradeSoundKind, string>> = {};

/**
 * Returns a cached `data:audio/wav;base64,...` URI for Web Audio / HTML5 `<audio>`.
 */
export function buildTradeSoundDataUri(
  kind: TradeSoundKind,
  sampleRate = TRADE_SOUND_SAMPLE_RATE,
): string {
  if (sampleRate === TRADE_SOUND_SAMPLE_RATE && cachedDataUris[kind]) {
    return cachedDataUris[kind]!;
  }
  const uri = `data:audio/wav;base64,${encodeUint8ArrayToBase64(buildTradeSoundWavBytes(kind, sampleRate))}`;
  if (sampleRate === TRADE_SOUND_SAMPLE_RATE) {
    cachedDataUris[kind] = uri;
  }
  return uri;
}

/**
 * Self-contained, pure-ASCII HTML document loaded by the hidden `<TradeSoundHost />`
 * WebView on Android & iOS. Synthesizes all 3 institutional WAV/AudioBuffer cues
 * locally (<4 ms, zero network, ~3.4 KB) and runs a dual-engine player:
 *   1. Web Audio API (`AudioBufferSourceNode`) when `AudioContext.state === 'running'`
 *      for sub-5 ms polyphonic playback without interrupting background music.
 *   2. Pre-loaded 2-slot HTML5 `<audio playsinline>` data-URI WAV pool when WebKit
 *      keeps `AudioContext` suspended (allowed via `mediaPlaybackRequiresUserAction={false}`),
 *      while asynchronously resuming `AudioContext` for subsequent plays.
 */
export const TRADE_SOUND_WEBVIEW_HTML = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:transparent;overflow:hidden;">
<script>
(function(){
  var SR = ${TRADE_SOUND_SAMPLE_RATE};
  var RECIPES = ${JSON.stringify(TRADE_SOUND_RECIPES)};
  var audioCtx = null;
  var audioBuffers = {};
  var audioPools = {};
  var poolCursor = { buy: 0, sell: 0, close: 0 };

  function synthFloats(recipe) {
    var total = Math.max(1, Math.round(recipe.totalDurationSec * SR));
    var raw = new Float32Array(total);
    var atk = 0.0045;
    var rel = 0.014;
    var twoPi = Math.PI * 2;
    for (var n = 0; n < recipe.notes.length; n++) {
      var note = recipe.notes[n];
      var s0 = Math.max(0, Math.floor(note.startSec * SR));
      var s1 = Math.min(total, Math.ceil((note.startSec + note.durationSec) * SR));
      for (var i = s0; i < s1; i++) {
        var t = (i - s0) / SR;
        var rem = note.durationSec - t;
        if (t < 0 || rem <= 0) continue;
        var aEnv = t < atk ? (0.5 - 0.5 * Math.cos(Math.PI * t / atk)) : 1;
        var rEnv = rem < rel ? (0.5 - 0.5 * Math.cos(Math.PI * rem / rel)) : 1;
        var d1 = Math.exp(-t * note.decayRate);
        var d2 = Math.exp(-t * note.decayRate * 1.65);
        var d3 = Math.exp(-t * note.decayRate * 2.8);
        var ph = twoPi * note.freqHz * t;
        var v = Math.sin(ph) * d1 + Math.sin(ph * 2) * note.harmonic2 * d2 + Math.sin(ph * 3) * note.harmonic3 * d3;
        raw[i] += v * aEnv * rEnv * note.gain;
      }
    }
    var peak = 0;
    for (var j = 0; j < total; j++) {
      var av = Math.abs(raw[j]);
      if (av > peak) peak = av;
    }
    var sc = peak > 1e-6 ? recipe.targetPeak / peak : 0;
    for (var k = 0; k < total; k++) {
      var sv = raw[k] * sc;
      raw[k] = sv > 0.98 ? 0.98 : (sv < -0.98 ? -0.98 : sv);
    }
    return raw;
  }

  function floatsToWavDataUri(floats) {
    var dataSize = floats.length * 2;
    var buf = new ArrayBuffer(44 + dataSize);
    var bytes = new Uint8Array(buf);
    var view = new DataView(buf);
    function w(off, txt) { for (var i = 0; i < txt.length; i++) bytes[off + i] = txt.charCodeAt(i); }
    w(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true);
    w(8, 'WAVE'); w(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, SR, true); view.setUint32(28, SR * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    w(36, 'data'); view.setUint32(40, dataSize, true);
    for (var i = 0; i < floats.length; i++) {
      view.setInt16(44 + i * 2, Math.round(floats[i] * 32767), true);
    }
    var bin = '';
    var chunk = 8192;
    for (var c = 0; c < bytes.length; c += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(c, Math.min(c + chunk, bytes.length)));
    }
    return 'data:audio/wav;base64,' + btoa(bin);
  }

  function ensureAmbientAudioSession() {
    try {
      if (typeof navigator !== 'undefined' && navigator && navigator.audioSession && navigator.audioSession.type !== 'ambient') {
        navigator.audioSession.type = 'ambient';
      }
    } catch (e) {}
  }

  function ensureAudioContext() {
    ensureAmbientAudioSession();
    if (audioCtx) return audioCtx;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        audioCtx = new Ctx();
      }
    } catch (e) {
      audioCtx = null;
    }
    return audioCtx;
  }

  function initSounds() {
    ensureAmbientAudioSession();
    var ctx = ensureAudioContext();
    var kinds = ['buy', 'sell', 'close'];
    for (var k = 0; k < kinds.length; k++) {
      var kind = kinds[k];
      var floats = synthFloats(RECIPES[kind]);
      if (ctx) {
        try {
          var ab = ctx.createBuffer(1, floats.length, SR);
          ab.getChannelData(0).set(floats);
          audioBuffers[kind] = ab;
        } catch (e) {}
      }
      var uri = floatsToWavDataUri(floats);
      var pool = [];
      for (var slot = 0; slot < 2; slot++) {
        try {
          var el = document.createElement('audio');
          el.setAttribute('playsinline', '');
          el.setAttribute('webkit-playsinline', '');
          el.preload = 'auto';
          el.volume = 0.92;
          el.src = uri;
          try { el.load(); } catch (e) {}
          pool.push(el);
        } catch (e) {}
      }
      audioPools[kind] = pool;
    }
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try { ctx.resume().catch(function(){}); } catch (e) {}
    }
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
      window.ReactNativeWebView.postMessage('SOUND_READY');
    }
  }

  function playViaWebAudio(kind) {
    ensureAmbientAudioSession();
    if (!audioCtx || !audioBuffers[kind]) return false;
    try {
      var src = audioCtx.createBufferSource();
      src.buffer = audioBuffers[kind];
      var gain = audioCtx.createGain();
      gain.gain.value = 0.95;
      src.connect(gain);
      gain.connect(audioCtx.destination);
      src.onended = function() {
        try {
          src.onended = null;
          src.disconnect();
          gain.disconnect();
        } catch (_e) {}
      };
      src.start(0);
      return true;
    } catch (e) {
      return false;
    }
  }

  function playViaHtmlAudio(kind) {
    ensureAmbientAudioSession();
    var pool = audioPools[kind];
    if (!pool || !pool.length) return false;
    var idx = poolCursor[kind] % pool.length;
    poolCursor[kind] = (idx + 1) % pool.length;
    var el = pool[idx];
    try {
      el.pause();
      el.currentTime = 0;
      el.volume = 0.92;
      var p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function() {
          if (audioCtx && typeof audioCtx.resume === 'function') {
            audioCtx.resume().then(function() { playViaWebAudio(kind); }).catch(function(){});
          }
        });
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  window.__rtx5ResumeAudio = function() {
    ensureAmbientAudioSession();
    var ctx = ensureAudioContext();
    if (ctx && ctx.state !== 'running' && typeof ctx.resume === 'function') {
      try { ctx.resume().catch(function(){}); } catch (e) {}
    }
  };

  window.__rtx5SuspendAudio = function() {
    try {
      var els = document.querySelectorAll('audio');
      for (var i = 0; i < els.length; i++) {
        try { els[i].pause(); els[i].currentTime = 0; } catch (_e) {}
      }
    } catch (_e) {}
    if (audioCtx && audioCtx.state === 'running' && typeof audioCtx.suspend === 'function') {
      try { audioCtx.suspend().catch(function(){}); } catch (_e) {}
    }
  };

  window.__rtx5PlayTradeSound = function(kind) {
    if (kind !== 'buy' && kind !== 'sell' && kind !== 'close') return;
    ensureAmbientAudioSession();
    if (audioCtx && audioCtx.state === 'running' && playViaWebAudio(kind)) {
      return;
    }
    var played = playViaHtmlAudio(kind);
    if (audioCtx && audioCtx.state !== 'running' && typeof audioCtx.resume === 'function') {
      try {
        var r = audioCtx.resume();
        if (!played && r && typeof r.then === 'function') {
          r.then(function() { playViaWebAudio(kind); }).catch(function(){});
        } else if (r && typeof r.catch === 'function') {
          r.catch(function(){});
        }
      } catch (e) {}
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSounds);
  } else {
    initSounds();
  }
})();
</script>
</body>
</html>`;

