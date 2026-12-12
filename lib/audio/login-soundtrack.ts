// Trilha da tela de login e som de anilha ao entrar.
// Origem do áudio: sintetizado em tempo real com a Web Audio API por este arquivo
// (Orquestra.cs, 2026-12). Nenhum arquivo de música ou amostra externa é usado.

const PREFERENCE_KEY = "orquestra_fit_login_sound";
const BPM = 128;
const STEP = 60 / BPM / 4; // semicolcheia
const MASTER_VOLUME = 0.38;
// Lá menor: Am – F – C – G, um acorde por compasso (16 passos).
const BASS_ROOTS = [55, 43.65, 65.41, 49];
const LEAD_NOTES = [[440, 523.25, 659.25], [349.23, 440, 523.25], [392, 523.25, 659.25], [392, 493.88, 587.33]];

let context: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let scheduler: number | null = null;
let nextStepTime = 0;
let step = 0;

export function loginSoundEnabled() {
  try { return window.localStorage.getItem(PREFERENCE_KEY) !== "off"; } catch { return true; }
}

export function setLoginSoundEnabled(enabled: boolean) {
  try { window.localStorage.setItem(PREFERENCE_KEY, enabled ? "on" : "off"); } catch { /* armazenamento indisponível */ }
  if (!enabled) stopLoginMusic(0.2);
}

function makeNoise(ctx: BaseAudioContext) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function audio() {
  if (typeof window === "undefined") return null;
  if (!context) {
    const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    context = new AudioContextClass();
    noiseBuffer = makeNoise(context);
  }
  if (context.state === "suspended") void context.resume();
  return context;
}

function envelope(ctx: BaseAudioContext, destination: AudioNode, time: number, peak: number, decay: number) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(peak, time + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);
  gain.connect(destination);
  return gain;
}

function noise(ctx: BaseAudioContext, time: number, duration: number, filter: BiquadFilterNode, gain: GainNode) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  source.connect(filter).connect(gain);
  source.start(time);
  source.stop(time + duration);
}

function kick(ctx: BaseAudioContext, out: AudioNode, time: number) {
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(150, time);
  osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);
  osc.connect(envelope(ctx, out, time, 1, 0.32));
  osc.start(time); osc.stop(time + 0.34);
}

function hat(ctx: BaseAudioContext, out: AudioNode, time: number, open: boolean) {
  const filter = ctx.createBiquadFilter(); filter.type = "highpass"; filter.frequency.value = 7000;
  noise(ctx, time, open ? 0.18 : 0.05, filter, envelope(ctx, out, time, open ? 0.22 : 0.16, open ? 0.16 : 0.045));
}

function clap(ctx: BaseAudioContext, out: AudioNode, time: number) {
  const filter = ctx.createBiquadFilter(); filter.type = "bandpass"; filter.frequency.value = 1800; filter.Q.value = 0.9;
  noise(ctx, time, 0.2, filter, envelope(ctx, out, time, 0.5, 0.18));
}

function bass(ctx: BaseAudioContext, out: AudioNode, time: number, frequency: number) {
  const osc = ctx.createOscillator(); osc.type = "sawtooth"; osc.frequency.value = frequency;
  const filter = ctx.createBiquadFilter(); filter.type = "lowpass";
  filter.frequency.setValueAtTime(900, time); filter.frequency.exponentialRampToValueAtTime(180, time + STEP * 1.6);
  osc.connect(filter).connect(envelope(ctx, out, time, 0.42, STEP * 1.8));
  osc.start(time); osc.stop(time + STEP * 2);
}

function pluck(ctx: BaseAudioContext, out: AudioNode, time: number, frequency: number) {
  const osc = ctx.createOscillator(); osc.type = "square"; osc.frequency.value = frequency;
  const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 2600;
  osc.connect(filter).connect(envelope(ctx, out, time, 0.07, 0.16));
  osc.start(time); osc.stop(time + 0.2);
}

function scheduleStep(ctx: BaseAudioContext, out: AudioNode, time: number, index: number) {
  const bar = Math.floor(index / 16) % 4;
  const beatStep = index % 16;
  if (beatStep % 4 === 0) kick(ctx, out, time);
  if (beatStep === 4 || beatStep === 12) clap(ctx, out, time);
  if (beatStep % 4 === 2) hat(ctx, out, time, true);
  else if (beatStep % 2 === 1) hat(ctx, out, time, false);
  if (beatStep % 4 !== 0) bass(ctx, out, time, BASS_ROOTS[bar] * (beatStep % 8 === 6 ? 2 : 1));
  if (index % 32 >= 16 && beatStep % 3 === 0) pluck(ctx, out, time, LEAD_NOTES[bar][(beatStep / 3) % 3]);
}

/** Começa a trilha em loop. Precisa vir de um gesto do usuário (toque ou tecla), por regra dos navegadores. */
export function startLoginMusic() {
  if (scheduler !== null || !loginSoundEnabled()) return;
  const ctx = audio(); if (!ctx) return;
  master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, ctx.currentTime);
  master.gain.exponentialRampToValueAtTime(MASTER_VOLUME, ctx.currentTime + 1.2);
  master.connect(ctx.destination);
  const out = master;
  nextStepTime = ctx.currentTime + 0.08; step = 0;
  scheduler = window.setInterval(() => {
    while (nextStepTime < ctx.currentTime + 0.12) {
      scheduleStep(ctx, out, nextStepTime, step);
      nextStepTime += STEP; step += 1;
    }
  }, 25);
}

export function stopLoginMusic(fadeSeconds = 0.6) {
  if (scheduler !== null) { window.clearInterval(scheduler); scheduler = null; }
  const ctx = context; const out = master; master = null;
  if (!ctx || !out) return;
  out.gain.cancelScheduledValues(ctx.currentTime);
  out.gain.setValueAtTime(Math.max(out.gain.value, 0.0001), ctx.currentTime);
  out.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + fadeSeconds);
  window.setTimeout(() => out.disconnect(), (fadeSeconds + 0.1) * 1000);
}

function plateHit(ctx: BaseAudioContext, out: AudioNode, time: number, base: number, level: number) {
  // Anilha de ferro: parciais inarmônicos com decaimentos diferentes + estalo de impacto.
  [[1, 1.4], [2.32, 1.1], [3.41, 0.8], [4.97, 0.55], [6.73, 0.35], [8.9, 0.22]].forEach(([ratio, decay], index) => {
    const osc = ctx.createOscillator(); osc.frequency.value = base * ratio;
    osc.connect(envelope(ctx, out, time, level / (index + 1.4), decay));
    osc.start(time); osc.stop(time + decay + 0.05);
  });
  const filter = ctx.createBiquadFilter(); filter.type = "bandpass"; filter.frequency.value = 3200; filter.Q.value = 0.7;
  noise(ctx, time, 0.06, filter, envelope(ctx, out, time, level * 0.9, 0.05));
}

function schedulePlateClang(ctx: BaseAudioContext, out: AudioNode, time: number) {
  plateHit(ctx, out, time, 318, 0.9);
  plateHit(ctx, out, time + 0.085, 271, 0.65);
}

/** Som de anilhas batendo, tocado quando a pessoa entra no app. */
export function playPlateClang() {
  if (!loginSoundEnabled()) return;
  const ctx = audio(); if (!ctx) return;
  const out = ctx.createGain(); out.gain.value = 0.5; out.connect(ctx.destination);
  schedulePlateClang(ctx, out, ctx.currentTime + 0.02);
  window.setTimeout(() => out.disconnect(), 2000);
}

/** Renderiza a trilha (e a anilha no fim) num contexto offline, para ouvir e revisar fora do app. */
export function renderLoginSoundPreview(ctx: OfflineAudioContext, seconds: number) {
  noiseBuffer = makeNoise(ctx);
  const music = ctx.createGain(); music.gain.value = MASTER_VOLUME; music.connect(ctx.destination);
  const steps = Math.floor((seconds - 2) / STEP);
  for (let index = 0; index < steps; index++) scheduleStep(ctx, music, 0.05 + index * STEP, index);
  const clang = ctx.createGain(); clang.gain.value = 0.5; clang.connect(ctx.destination);
  schedulePlateClang(ctx, clang, 0.05 + steps * STEP + 0.2);
}
