// Quiz Dash sound effects: all sounds are generated in code (no audio files needed)
let ctx = null, master = null;
let muted = localStorage.getItem('qd-muted') === '1';
const VOLUME = 0.5;
const lastPlayed = {};

// Browsers only allow sound after the player clicks or presses a key
export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : VOLUME;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export function toggleMute() {
  muted = !muted;
  localStorage.setItem('qd-muted', muted ? '1' : '0');
  if (master) master.gain.value = muted ? 0 : VOLUME;
  return muted;
}

// ---------- Building blocks ----------
let noiseBuf = null;
function noiseSource() {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  return s;
}

// A pitched beep that can slide from f0 to f1
function tone(out, { type = 'sine', f0, f1 = f0, dur, vol = 0.5, at = 0 }) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

// A burst of filtered noise (for hits, splashes, whooshes)
function burst(out, { dur, vol = 0.5, filter = 'lowpass', f0 = 1000, f1 = f0, q = 1, at = 0 }) {
  const t = ctx.currentTime + at;
  const s = noiseSource(), bq = ctx.createBiquadFilter(), g = ctx.createGain();
  bq.type = filter;
  bq.Q.value = q;
  bq.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) bq.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(bq);
  bq.connect(g);
  g.connect(out);
  s.start(t);
  s.stop(t + dur + 0.05);
}

// ---------- Sound library ----------
const SOUNDS = {
    throw: o => burst(o, { filter: 'bandpass', f0: 500, f1: 1500, q: 2, dur: 0.2, vol: 0.4 }),
  boom: o => {
    burst(o, { f0: 2500, f1: 80, dur: 0.9, vol: 1 });
    tone(o, { type: 'sine', f0: 90, f1: 30, dur: 0.7, vol: 1 });
    tone(o, { type: 'square', f0: 60, f1: 30, dur: 0.25, vol: 0.3 });
  },
    plop: o => {
    tone(o, { type: 'sine', f0: 600, f1: 150, dur: 0.15, vol: 0.5 });
    burst(o, { f0: 1500, f1: 300, dur: 0.2, vol: 0.3 });
  },
  stroke: o => burst(o, { filter: 'bandpass', f0: 900, f1: 400, q: 2, dur: 0.18, vol: 0.35 }),
  wave: o => {
    burst(o, { f0: 3000, f1: 200, dur: 0.6, vol: 0.7 });
    tone(o, { type: 'sine', f0: 120, f1: 60, dur: 0.3, vol: 0.4 });
  },
    punch: o => {
    burst(o, { f0: 3000, f1: 400, dur: 0.12, vol: 0.8 });
    tone(o, { type: 'sine', f0: 180, f1: 70, dur: 0.18, vol: 0.8 });
  },
  swing: o => burst(o, { filter: 'bandpass', f0: 800, f1: 2000, q: 3, dur: 0.15, vol: 0.4 }),
  dash: o => {
    burst(o, { filter: 'bandpass', f0: 600, f1: 3000, q: 2, dur: 0.3, vol: 0.5 });
    tone(o, { type: 'triangle', f0: 400, f1: 900, dur: 0.2, vol: 0.15 });
  },
  superjump: o => {
    tone(o, { type: 'square', f0: 200, f1: 1200, dur: 0.35, vol: 0.15 });
    tone(o, { type: 'sine', f0: 300, f1: 1600, dur: 0.4, vol: 0.3 });
  },
  shield: o => [523, 784, 1047].forEach((f, i) =>
    tone(o, { type: 'sine', f0: f, dur: 0.5, vol: 0.25, at: i * 0.05 })),
  block: o => tone(o, { type: 'triangle', f0: 1400, f1: 900, dur: 0.15, vol: 0.4 }),
  ready: o => tone(o, { type: 'sine', f0: 1000, dur: 0.08, vol: 0.2 }),
  jump: o => tone(o, { type: 'square', f0: 300, f1: 650, dur: 0.12, vol: 0.12 }),

  dive: o => burst(o, { filter: 'bandpass', f0: 1200, f1: 300, q: 2, dur: 0.25, vol: 0.4 }),

  boing: o => {
    tone(o, { type: 'sine', f0: 110, f1: 520, dur: 0.4, vol: 0.6 });
    tone(o, { type: 'triangle', f0: 220, f1: 1040, dur: 0.3, vol: 0.2 });
  },

  hit: o => {
    tone(o, { type: 'sine', f0: 200, f1: 60, dur: 0.15, vol: 0.6 });
    burst(o, { f0: 1500, f1: 300, dur: 0.08, vol: 0.4 });
  },

  thwack: o => {
    burst(o, { f0: 4000, f1: 200, dur: 0.25, vol: 0.9 });
    tone(o, { type: 'sine', f0: 130, f1: 40, dur: 0.35, vol: 0.9 });
    tone(o, { type: 'square', f0: 90, f1: 40, dur: 0.12, vol: 0.25 });
  },

  splash: o => {
    burst(o, { f0: 5000, f1: 300, dur: 0.8, vol: 0.6 });
    burst(o, { filter: 'bandpass', f0: 1500, f1: 600, q: 1.5, dur: 0.35, vol: 0.5, at: 0.05 });
  },

  crack: o => {
    burst(o, { filter: 'highpass', f0: 2500, dur: 0.05, vol: 0.5 });
    burst(o, { filter: 'highpass', f0: 1800, dur: 0.07, vol: 0.4, at: 0.09 });
  },

  correct: o => [660, 880, 1320].forEach((f, i) =>
    tone(o, { type: 'triangle', f0: f, dur: 0.22, vol: 0.4, at: i * 0.08 })),

  wrong: o => {
    tone(o, { type: 'sawtooth', f0: 200, f1: 110, dur: 0.4, vol: 0.3 });
    tone(o, { type: 'square', f0: 150, f1: 100, dur: 0.4, vol: 0.15 });
  },

  reveal: o => {
    tone(o, { type: 'sine', f0: 1200, dur: 0.15, vol: 0.3 });
    tone(o, { type: 'sine', f0: 1600, dur: 0.25, vol: 0.3, at: 0.1 });
  },

  start: o => {
    tone(o, { type: 'square', f0: 440, dur: 0.15, vol: 0.2 });
    tone(o, { type: 'square', f0: 440, dur: 0.15, vol: 0.2, at: 0.3 });
    tone(o, { type: 'square', f0: 880, dur: 0.4, vol: 0.25, at: 0.6 });
  },

  finish: o => [523, 659, 784, 1047].forEach((f, i) =>
    tone(o, { type: 'triangle', f0: f, dur: i === 3 ? 0.6 : 0.15, vol: 0.4, at: i * 0.1 })),

  win: o => [523, 523, 523, 659, 784, 659, 784].forEach((f, i) =>
    tone(o, { type: 'square', f0: f, dur: i === 6 ? 0.7 : 0.14, vol: 0.2, at: [0, .15, .3, .45, .7, .9, 1.05][i] })),

  lose: o => [392, 370, 349, 330].forEach((f, i) =>
    tone(o, { type: 'sawtooth', f0: f, f1: i === 3 ? f * 0.9 : f, dur: i === 3 ? 0.9 : 0.3, vol: 0.2, at: i * 0.35 })),
};

// Play a sound. volume: 0 to 1
export function play(type, volume = 1) {
  if (!ctx || muted || !SOUNDS[type] || volume <= 0) return;
  const now = performance.now();
  if (now - (lastPlayed[type] || 0) < 40) return; // avoid stacking the same sound
  lastPlayed[type] = now;
  const out = ctx.createGain();
  out.gain.value = Math.min(1, volume);
  out.connect(master);
  SOUNDS[type](out);
}
