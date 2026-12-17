/*
 * A short, gentle two-note chime made with the Web Audio API (no sound file needed).
 * Audio is primed on the first real user interaction so later background alerts can sound.
 */
let ctx: AudioContext | null = null;
let pending = false;
let lastPlayed = 0;
let lastFeedbackPlayed = 0;
let listening = false;
let globalFeedbackSounds = false;

export function setGlobalFeedbackSoundsEnabled(enabled: boolean | undefined) {
  globalFeedbackSounds = enabled === true;
  if (globalFeedbackSounds === false) pending = false;
}

function soundsEnabled() {
  return globalFeedbackSounds;
}

function getContext() {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = ctx || new AC();
  return ctx;
}

function playNotes(c: AudioContext, notes: Array<[number, number]>, duration: number, volume: number) {
  if (!soundsEnabled()) return;
  const t = c.currentTime + 0.02;
  notes.forEach(([freq, delay]) => {
    const o = c.createOscillator(); const g = c.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t + delay);
    g.gain.exponentialRampToValueAtTime(volume, t + delay + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + delay + duration);
    o.connect(g).connect(c.destination); o.start(t + delay); o.stop(t + delay + duration + 0.02);
  });
}
function play(c: AudioContext) {
  playNotes(c, [[880, 0], [1318.5, 0.16]], 0.6, 0.22);
}
function unlock() {
  try {
    const c = getContext();
    if (!c) return;
    void c.resume().then(() => {
      if (pending && c.state === 'running') {
        pending = false;
        play(c);
      }
    }).catch(() => undefined);
  } catch { /* sound not available */ }
}
export function prepareAlertSounds() {
  if (typeof window === 'undefined' || listening) return;
  listening = true;
  const start = () => {
    window.removeEventListener('pointerdown', start);
    window.removeEventListener('keydown', start);
    listening = false;
    unlock();
  };
  window.addEventListener('pointerdown', start, { once: true });
  window.addEventListener('keydown', start, { once: true });
}
export function playChime() {
  try {
    if (!soundsEnabled()) { pending = false; return; }
    const now = Date.now();
    if (now - lastPlayed < 1200) return;
    lastPlayed = now;
    const c = getContext();
    if (!c) return;
    if (c.state === 'running') { play(c); return; }
    pending = true;
    void c.resume().then(() => {
      if (pending && c.state === 'running') {
        pending = false;
        play(c);
      }
    }).catch(() => prepareAlertSounds());
  } catch { /* sound not available */ }
}

export function playFeedbackTone(kind: 'success' | 'error') {
  try {
    if (!soundsEnabled()) return;
    const now = Date.now();
    if (now - lastFeedbackPlayed < 180) return;
    lastFeedbackPlayed = now;
    const c = getContext();
    if (!c) return;
    const notes: Array<[number, number]> = kind === 'success'
      ? [[740, 0], [988, 0.11]]
      : [[494, 0], [370, 0.11]];
    if (c.state === 'running') { playNotes(c, notes, 0.16, 0.1); return; }
    void c.resume().then(() => {
      if (c.state === 'running' && soundsEnabled()) playNotes(c, notes, 0.16, 0.1);
    }).catch(() => undefined);
  } catch { /* audio is optional; the text notification remains available */ }
}
