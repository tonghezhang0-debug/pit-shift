// Small synthesized cues keep the game self-contained and work after a user gesture.
// All sounds route through one master gain + compressor so they sit at a clear, consistent loudness without clipping.

interface Drive {
  low: OscillatorNode;
  high: OscillatorNode;
  gain: GainNode;
}

export interface AudioState {
  ctx: AudioContext;
  out: AudioNode;
  drive: Drive | null;
}

export interface AudioRef {
  current: AudioState | null;
}

function context(ref: AudioRef): AudioState | null {
  if (typeof window === "undefined") return null;
  const AudioContextClass = window.AudioContext || (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!ref.current) {
    const ctx = new AudioContextClass();
    const master = ctx.createGain();
    master.gain.value = .9;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 6;
    limiter.ratio.value = 4;
    limiter.attack.value = .003;
    limiter.release.value = .2;
    master.connect(limiter).connect(ctx.destination);
    ref.current = {ctx, out: master, drive: null};
  }
  if (ref.current.ctx.state === "suspended") ref.current.ctx.resume().catch(() => {});
  return ref.current;
}

// One plucked/chimed tone with a soft attack, a bright octave partner for body, and an exponential decay.
function note(out: AudioNode, ctx: AudioContext, frequency: number, at: number, length: number, volume = .09, type: OscillatorType = "triangle", end = frequency) {
  const oscillator = ctx.createOscillator(), partner = ctx.createOscillator(), gain = ctx.createGain(), partnerGain = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, at);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, end), at + length);
  partner.type = "sine";
  partner.frequency.setValueAtTime(frequency * 2, at);
  partner.frequency.exponentialRampToValueAtTime(Math.max(80, end * 2), at + length);
  partnerGain.gain.value = .22;
  gain.gain.setValueAtTime(.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + .01);
  gain.gain.exponentialRampToValueAtTime(.0001, at + length);
  oscillator.connect(gain);
  partner.connect(partnerGain).connect(gain);
  gain.connect(out);
  oscillator.start(at);
  partner.start(at);
  oscillator.stop(at + length + .02);
  partner.stop(at + length + .02);
}

// Short filtered noise burst: the "click" that makes actions feel physical.
function click(out: AudioNode, ctx: AudioContext, at: number, volume = .08) {
  const length = .03, buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate), data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  source.buffer = buffer;
  filter.type = "bandpass";
  filter.frequency.value = 2400;
  filter.Q.value = .8;
  gain.gain.setValueAtTime(volume, at);
  source.connect(filter).connect(gain).connect(out);
  source.start(at);
}

export function playCue(ref: AudioRef, enabled: boolean, kind: string, tier = 0) {
  if (!enabled) return;
  try {
    const state = context(ref);
    if (!state) return;
    const {ctx, out} = state;
    const t = ctx.currentTime + .005;
    if (kind === "open") {
      click(out, ctx, t, .05);
      note(out, ctx, 294, t, .14, .11, "triangle", 392);
      note(out, ctx, 494, t + .105, .24, .12, "triangle", 587);
    } else if (kind === "lock") {
      click(out, ctx, t, .1);
      note(out, ctx, 400, t, .07, .1, "square", 250);
    } else if (kind === "hint") {
      note(out, ctx, 440, t, .14, .1, "sine", 520);
      note(out, ctx, 587, t + .09, .2, .1, "sine", 587);
    } else if (kind === "error" || kind === "pass") {
      note(out, ctx, 245, t, .2, .1, "triangle", 165);
      if (kind === "pass") note(out, ctx, 196, t + .12, .24, .08, "sine", 147);
    } else if (kind === "reveal") {
      const notes = [392, 494, 587, 784, 988].slice(0, tier >= 4 ? 5 : tier >= 3 ? 4 : tier >= 2 ? 3 : 2);
      const level = .1 + Math.max(0, Math.min(tier, 4)) * .015;
      notes.forEach((pitch, i) => {
        const last = i === notes.length - 1;
        note(out, ctx, pitch, t + i * .09, last ? .34 : .18, last ? level + .03 : level, last ? "sine" : "triangle");
      });
      if (tier >= 2) click(out, ctx, t + notes.length * .09 - .02, .04);
    } else if (kind === "arrival") {
      note(out, ctx, tier >= 3 ? 784 : 587, t, .26, .11, "sine", tier >= 3 ? 880 : 659);
    } else if (kind === "toggle") {
      note(out, ctx, 523, t, .14, .09, "sine", 659);
    }
  } catch {}
}

export function startDrive(ref: AudioRef, enabled: boolean) {
  if (!enabled) return;
  try {
    const state = context(ref);
    if (!state || state.drive) return;
    const {ctx, out} = state;
    const low = ctx.createOscillator(), high = ctx.createOscillator();
    const filter = ctx.createBiquadFilter(), gain = ctx.createGain(), t = ctx.currentTime;
    low.type = "triangle";
    low.frequency.setValueAtTime(68, t);
    low.frequency.linearRampToValueAtTime(86, t + .6);
    high.type = "sawtooth";
    high.frequency.setValueAtTime(136, t);
    high.frequency.linearRampToValueAtTime(172, t + .6);
    filter.type = "lowpass";
    filter.frequency.value = 320;
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(.03, t + .16);
    low.connect(filter);
    high.connect(filter);
    filter.connect(gain).connect(out);
    low.start(t);
    high.start(t);
    state.drive = {low, high, gain};
  } catch {}
}

export function stopDrive(ref: AudioRef) {
  const state = ref.current;
  const drive = state?.drive;
  if (!state || !drive) return;
  const t = state.ctx.currentTime;
  drive.gain.gain.cancelScheduledValues(t);
  drive.gain.gain.setValueAtTime(Math.max(.0001, drive.gain.gain.value), t);
  drive.gain.gain.exponentialRampToValueAtTime(.0001, t + .18);
  drive.low.stop(t + .2);
  drive.high.stop(t + .2);
  state.drive = null;
}
