// Hands-free voice capture: starts listening, detects when the speaker stops,
// and returns a 16 kHz mono WAV (what speech-to-text likes best). No "stop" tap needed.
const TARGET_RATE = 16000;

export function createRecorder({ speechLevel = 0.02, minSpeechMs = 40, endSilenceMs = 1300, noSpeechMs = 8000, maxMs = 30000 } = {}) {
  let ctx, stream, source, node, chunks, state, watchdog, generation = 0;

  async function ensureMic(attempt) {
    if (stream) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      const e = new Error(window.isSecureContext ? 'This browser cannot use the microphone.' : 'The microphone needs a secure (https) connection.');
      e.code = 'unsupported';
      throw e;
    }
    let expired = false, timer;
    try {
      // A late permission response must never start a recording after the assistant was closed.
      const permission = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }).then((mic) => {
        if (expired || attempt !== generation) { mic.getTracks().forEach(t => t.stop()); return null; }
        return mic;
      });
      const mic = await Promise.race([
        permission,
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'NotAllowedError' })), 10000); }),
      ]);
      if (attempt !== generation) { mic?.getTracks().forEach(t => t.stop()); return false; }
      stream = mic;
      return !!stream;
    } catch (err) {
      if (attempt !== generation) return false;
      const e = new Error(err.name === 'NotAllowedError' ? 'Microphone permission was denied.' : 'No microphone was found.');
      e.code = err.name === 'NotAllowedError' ? 'denied' : 'no_mic';
      throw e;
    } finally { expired = true; clearTimeout(timer); }
  }

  // Resolves { wav: Blob|null, silent: boolean, ms }.
  async function listen({ onLevel, onSpeech, maxMs: limit = maxMs } = {}) {
    const attempt = ++generation;
    if (!await ensureMic(attempt) || attempt !== generation) return { wav: null, silent: true, cancelled: true };
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume();
    if (attempt !== generation) return { wav: null, silent: true, cancelled: true };
    return new Promise((resolve) => {
      source = ctx.createMediaStreamSource(stream);
      node = ctx.createScriptProcessor(4096, 1, 1);
      chunks = [];
      state = { started: performance.now(), lastVoice: 0, voicedSamples: 0, heard: false, done: false, resolve };
      watchdog = setInterval(() => { if (!state || state.done) return; const now=performance.now(); if ((state.heard && now-state.lastVoice>endSilenceMs)||(!state.heard && now-state.started>noSpeechMs)||now-state.started>limit) finish(); }, 200);
      node.onaudioprocess = (e) => {
        if (state.done) return;
        const data = e.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(data));
        const now = performance.now();
        const windowSize = Math.floor(ctx.sampleRate / 50);
        const minimumSamples = Math.ceil(ctx.sampleRate * minSpeechMs / 1000);
        let sum = 0;
        for (let start = 0; start < data.length; start += windowSize) {
          const end = Math.min(start + windowSize, data.length);
          let energy = 0;
          for (let i = start; i < end; i++) energy += data[i] * data[i];
          sum += energy;
          if (Math.sqrt(energy / (end - start)) > speechLevel) {
            state.voicedSamples += end - start;
            if (state.voicedSamples >= minimumSamples) {
              if (!state.heard) onSpeech?.();
              state.heard = true;
              state.lastVoice = now;
            }
          } else {
            state.voicedSamples = 0;
          }
        }
        onLevel?.(Math.sqrt(sum / data.length));
        const elapsed = now - state.started;
        if ((state.heard && now - state.lastVoice > endSilenceMs) || (!state.heard && elapsed > noSpeechMs) || elapsed > limit) finish();
      };
      source.connect(node);
      node.connect(ctx.destination);
    });
  }

  function finish() {
    if (!state || state.done) return;
    state.done = true;
    clearInterval(watchdog);
    try { source.disconnect(); node.disconnect(); } catch { /* already */ }
    const silent = !state.heard;
    const captureEnd = performance.now();
    performance.measure('bd.voice.capture', { start: state.started, end: captureEnd });
    if (!silent) performance.measure('bd.voice.endpoint', { start: state.lastVoice, end: captureEnd });
    const wav = silent ? null : encodeWav(merge(chunks), ctx.sampleRate);
    if (wav) performance.measure('bd.voice.encode', { start: captureEnd });
    state.resolve({ wav, silent, endedAt: state.lastVoice || null, ms: Math.round(performance.now() - state.started) });
  }
  function cancel() {
    generation++;
    if (!state || state.done) return;
    state.done = true;
    clearInterval(watchdog);
    try { source.disconnect(); node.disconnect(); } catch { /* already */ }
    state.resolve({ wav: null, silent: true, cancelled: true });
  }
  function release() {
    cancel();
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    ctx?.close?.().catch(() => {}); ctx = null;
  }
  return { listen, stop: finish, cancel, release, get active() { return !!state && !state.done; } };
}

function merge(list) {
  const out = new Float32Array(list.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of list) { out.set(c, o); o += c.length; }
  return out;
}
function downsample(buf, rate) {
  if (rate === TARGET_RATE) return buf;
  const ratio = rate / TARGET_RATE;
  const out = new Float32Array(Math.floor(buf.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(buf.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += buf[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}
function encodeWav(samples, rate) {
  const data = downsample(samples, rate);
  const buffer = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + data.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, TARGET_RATE, true);
  v.setUint32(28, TARGET_RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, data.length * 2, true);
  for (let i = 0, o = 44; i < data.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, data[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

// Consultation recorder: deliberate start, visible, pausable, auto-stops. Cuts the audio into
// short pieces at natural pauses (≈20–28 s) so each can be transcribed while the talk continues.
// Nothing is kept in the browser after a piece is handed over; the mic is released on stop.
export function createSegmentRecorder({ onSegment, onLevel, onAutoStop, minMs = 20000, maxMs = 28000, quietMs = 450, quietLevel = 0.015, limitMs = 20 * 60000 } = {}) {
  let ctx, stream, source, node, chunks = [], segStart = 0, quietSince = 0, seq = 0, total = 0, state = 'idle';
  const now = () => performance.now();
  function cut() {
    if (!chunks.length) return;
    const wav = encodeWav(merge(chunks), ctx.sampleRate);
    chunks = [];
    segStart = now();
    onSegment?.(wav, seq++);
  }
  async function start() {
    if (state === 'recording') return;
    if (!stream) {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(window.isSecureContext ? 'This browser cannot use the microphone.' : 'The microphone needs a secure (https) connection.'), { code: 'unsupported' });
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); } catch (err) {
        throw Object.assign(new Error(err.name === 'NotAllowedError' ? 'Microphone permission was denied.' : 'No microphone was found.'), { code: 'denied' });
      }
    }
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume();
    source = ctx.createMediaStreamSource(stream);
    node = ctx.createScriptProcessor(4096, 1, 1);
    segStart = now();
    quietSince = 0;
    let last = now();
    node.onaudioprocess = (e) => {
      if (state !== 'recording') return;
      const data = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(data));
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      onLevel?.(rms);
      const t = now();
      total += t - last; last = t;
      if (rms < quietLevel) { if (!quietSince) quietSince = t; } else quietSince = 0;
      const len = t - segStart;
      if ((len > minMs && quietSince && t - quietSince > quietMs) || len > maxMs) cut();
      if (total > limitMs) { stop(); onAutoStop?.(); }
    };
    source.connect(node);
    node.connect(ctx.destination);
    state = 'recording';
  }
  function pause() {
    if (state !== 'recording') return;
    state = 'paused';
    try { source.disconnect(); node.disconnect(); } catch { /* ok */ }
    cut();
  }
  function stop() {
    if (state === 'idle' || state === 'stopped') return;
    const wasRecording = state === 'recording';
    state = 'stopped';
    if (wasRecording) { try { source.disconnect(); node.disconnect(); } catch { /* ok */ } }
    cut();
    stream?.getTracks().forEach((tr) => tr.stop()); // release the mic: the browser's recording light goes off
    stream = null;
  }
  return { start, pause, resume: start, stop, get state() { return state; }, get seconds() { return Math.round(total / 1000); } };
}
