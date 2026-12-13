import { playB64, stopSpeaking } from './core.js';

export function createWorkspacePlayback() {
  let context;
  let cancelPlayback;
  let revision = 0;

  // Call synchronously from Speak or Listen so a reply can play after the network request.
  function unlock() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      context ||= new AudioContext();
      if (context.state !== 'running') void context.resume().catch(() => {});
    } catch { /* the native audio player is also available */ }
  }

  function stop() {
    revision++;
    cancelPlayback?.();
    stopSpeaking();
  }

  async function play(wav, onPlaying) {
    const attempt = revision;
    if (context?.state === 'running') {
      try {
        const bytes = Uint8Array.from(atob(wav), char => char.charCodeAt(0));
        const buffer = await context.decodeAudioData(bytes.buffer);
        if (attempt !== revision) return false;
        if (context.state === 'running') {
          return await new Promise((resolve, reject) => {
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.connect(context.destination);
            const finish = (played) => {
              cancelPlayback = null;
              source.onended = null;
              source.disconnect();
              resolve(played);
            };
            source.onended = () => finish(true);
            cancelPlayback = () => {
              source.stop();
              finish(false);
            };
            try {
              source.start();
            } catch (error) {
              cancelPlayback = null;
              source.onended = null;
              source.disconnect();
              reject(error);
              return;
            }
            onPlaying();
          });
        }
      } catch { /* the native player also accepts formats the audio context cannot decode */ }
    }
    return attempt === revision && playB64(wav, onPlaying);
  }

  function close() {
    stop();
    if (context && typeof context.close==='function') void context.close().catch(()=>{});
    context=null;
  }

  return { unlock, play, stop, close };
}
