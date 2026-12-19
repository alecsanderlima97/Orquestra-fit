// Trilha da tela de login e som de anilha ao entrar.
// Música: "Vastness", de Andrew Ev, baixada do Mixkit sob a licença
// Stock Music Free License (uso em projetos web comerciais e não comerciais).
// A anilha continua sendo sintetizada localmente para não adicionar outro asset.

const PREFERENCE_KEY = "orquestra_fit_login_sound";
const BPM = 112;
const STEP = 60 / BPM / 4; // semicolcheia
const MASTER_VOLUME = 0.32;
// Eletrônica melódica: Am7 – Fmaj7 – Cmaj7 – Gsus2, com arpejo e synth principal.
const BASS_ROOTS = [55, 43.65, 65.41, 49];
const PAD_CHORDS = [
  [220, 261.63, 329.63, 392, 440],
  [174.61, 220, 261.63, 329.63],
  [261.63, 329.63, 392, 493.88],
  [196, 246.94, 293.66, 392],
];
const ARP_NOTES = [
  [440, 523.25, 659.25, 783.99],
  [349.23, 440, 523.25, 659.25],
  [523.25, 659.25, 783.99, 987.77],
  [392, 493.88, 587.33, 783.99],
];
const LEAD_NOTES = [[659.25, 783.99, 880], [523.25, 659.25, 783.99], [783.99, 880, 987.77], [587.33, 783.99, 880]];

let context: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let scheduler: number | null = null;
let loginMusic: HTMLAudioElement | null = null;
let loginMusicFadeTimer: number | null = null;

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
  osc.frequency.setValueAtTime(110, time);
  osc.frequency.exponentialRampToValueAtTime(38, time + 0.18);
  osc.connect(envelope(ctx, out, time, 0.5, 0.38));
  osc.start(time); osc.stop(time + 0.4);
}

function hat(ctx: BaseAudioContext, out: AudioNode, time: number, open = false) {
  const filter = ctx.createBiquadFilter(); filter.type = "highpass"; filter.frequency.value = 8200;
  noise(ctx, time, open ? 0.14 : 0.035, filter, envelope(ctx, out, time, open ? 0.1 : 0.06, open ? 0.13 : 0.032));
}

function snap(ctx: BaseAudioContext, out: AudioNode, time: number) {
  const filter = ctx.createBiquadFilter(); filter.type = "bandpass"; filter.frequency.value = 2400; filter.Q.value = 1.2;
  noise(ctx, time, 0.1, filter, envelope(ctx, out, time, 0.22, 0.1));
}

function bass(ctx: BaseAudioContext, out: AudioNode, time: number, frequency: number) {
  const osc = ctx.createOscillator(); osc.type = "triangle"; osc.frequency.value = frequency;
  const filter = ctx.createBiquadFilter(); filter.type = "lowpass";
  filter.frequency.setValueAtTime(500, time); filter.frequency.exponentialRampToValueAtTime(140, time + STEP * 2.2);
  osc.connect(filter).connect(envelope(ctx, out, time, 0.4, STEP * 2.4));
  osc.start(time); osc.stop(time + STEP * 2.6);
}

function pad(ctx: BaseAudioContext, out: AudioNode, time: number, frequencies: number[]) {
  const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 1050; filter.Q.value = 0.45;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(0.095, time + 0.34);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + STEP * 15.6);
  gain.connect(filter); filter.connect(out);
  frequencies.forEach((frequency, index) => {
    const osc = ctx.createOscillator(); osc.type = index % 2 === 0 ? "sine" : "triangle";
    osc.frequency.value = frequency; osc.detune.value = index % 2 === 0 ? -3 : 3;
    osc.connect(gain); osc.start(time); osc.stop(time + STEP * 16.1);
  });
}

function pulse(ctx: BaseAudioContext, out: AudioNode, time: number, frequency: number) {
  const osc = ctx.createOscillator(); osc.type = "sine";
  osc.frequency.setValueAtTime(frequency, time); osc.frequency.exponentialRampToValueAtTime(frequency * 0.72, time + 0.12);
  osc.connect(envelope(ctx, out, time, 0.24, 0.26));
  osc.start(time); osc.stop(time + 0.26);
}

function synthNote(ctx: BaseAudioContext, out: AudioNode, time: number, frequency: number, peak = 0.07, decay = 0.22) {
  const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.setValueAtTime(2200, time); filter.frequency.exponentialRampToValueAtTime(700, time + decay);
  const gain = envelope(ctx, out, time, peak, decay); gain.disconnect(); gain.connect(filter); filter.connect(out);
  const osc = ctx.createOscillator(); osc.type = "triangle"; osc.frequency.value = frequency;
  const shimmer = ctx.createOscillator(); shimmer.type = "sine"; shimmer.frequency.value = frequency * 2;
  osc.connect(gain); shimmer.connect(gain); osc.start(time); shimmer.start(time); osc.stop(time + decay + 0.06); shimmer.stop(time + decay + 0.06);
}

function pluck(ctx: BaseAudioContext, out: AudioNode, time: number, frequency: number) {
  const osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.value = frequency;
  const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 1800;
  osc.connect(filter).connect(envelope(ctx, out, time, 0.055, 0.34));
  osc.start(time); osc.stop(time + 0.4);
}

function scheduleStep(ctx: BaseAudioContext, out: AudioNode, time: number, index: number) {
  const bar = Math.floor(index / 16) % 4;
  const beatStep = index % 16;
  if (beatStep === 0) {
    pad(ctx, out, time, PAD_CHORDS[bar]);
    kick(ctx, out, time);
    pulse(ctx, out, time + 0.018, BASS_ROOTS[bar] * 1.5);
  }
  if (beatStep === 8) { kick(ctx, out, time); pulse(ctx, out, time + 0.018, BASS_ROOTS[bar] * 1.5); }
  if (beatStep === 6 || beatStep === 14) snap(ctx, out, time);
  if (beatStep === 4 || beatStep === 12) hat(ctx, out, time, true);
  else if (beatStep % 2 === 1) hat(ctx, out, time);
  if (beatStep === 0 || beatStep === 3 || beatStep === 6 || beatStep === 8 || beatStep === 11 || beatStep === 14) bass(ctx, out, time, BASS_ROOTS[bar] * (beatStep === 3 || beatStep === 11 ? 1.5 : 1));
  if (beatStep % 2 === 0) synthNote(ctx, out, time + STEP * 0.04, ARP_NOTES[bar][(beatStep / 2) % 4], 0.052, 0.18);
  if (beatStep === 3 || beatStep === 7 || beatStep === 11 || beatStep === 15) synthNote(ctx, out, time, LEAD_NOTES[bar][(beatStep / 4) % 3], 0.085, 0.3);
}

/** Começa a trilha em loop. Precisa vir de um gesto do usuário (toque ou tecla), por regra dos navegadores. */
export function startLoginMusic() {
  if (loginMusic || scheduler !== null || !loginSoundEnabled() || typeof window === "undefined") return;
  const ctx = audio(); if (!ctx) return;
  const music = new Audio("/audio/login-vastness.mp3");
  music.loop = true;
  music.preload = "auto";
  music.volume = 0.0001;
  loginMusic = music;
  if (loginMusicFadeTimer !== null) window.clearInterval(loginMusicFadeTimer);
  const startedAt = performance.now();
  loginMusicFadeTimer = window.setInterval(() => {
    if (!loginMusic) return;
    const progress = Math.min(1, (performance.now() - startedAt) / 1200);
    loginMusic.volume = 0.24 * progress;
    if (progress >= 1 && loginMusicFadeTimer !== null) {
      window.clearInterval(loginMusicFadeTimer);
      loginMusicFadeTimer = null;
    }
  }, 40);
  void music.play().catch(() => {
    // O evento de toque/tecla normalmente libera o áudio. Se o navegador
    // ainda bloquear, remova o elemento para permitir uma nova tentativa.
    if (loginMusic === music) loginMusic = null;
    if (loginMusicFadeTimer !== null) {
      window.clearInterval(loginMusicFadeTimer);
      loginMusicFadeTimer = null;
    }
    music.pause();
    music.removeAttribute("src");
    music.load();
  });
}

export function stopLoginMusic(fadeSeconds = 0.6) {
  const music = loginMusic;
  loginMusic = null;
  if (loginMusicFadeTimer !== null && typeof window !== "undefined") {
    window.clearInterval(loginMusicFadeTimer);
    loginMusicFadeTimer = null;
  }
  if (music && typeof window !== "undefined") {
    const startedVolume = music.volume;
    const startedAt = performance.now();
    const fadeTimer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - startedAt) / Math.max(80, fadeSeconds * 1000));
      music.volume = startedVolume * (1 - progress);
      if (progress >= 1) {
        window.clearInterval(fadeTimer);
        music.pause();
        music.currentTime = 0;
        music.removeAttribute("src");
        music.load();
      }
    }, 30);
  }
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
