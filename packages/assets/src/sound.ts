// What the figure sounds like. It has 12 petals and 18 thorns, and two notes 12 to 18 apart are a fifth, so everything
// here is built on that one interval. Asking leaves it open. High risk puts a sour note in it, trembling as the thorns
// do. An answer closes it: up for yes, round again for always, down and damped for no.

export const RATE = 44100;
const D = 293.66;
const FIFTH = 18 / 12;

export type Cue = "ask" | "ask-high" | "allowed" | "always" | "denied" | "tick";

interface Note {
  /** When it starts, its pitch, how long it rings (all seconds and hertz), and how loud. */
  at: number;
  hz: number;
  ring: number;
  gain: number;
  /** Slower to arrive: softer. */
  attack?: number;
  /** Trembles this many times a second. */
  shake?: number;
  /** The pitch it slides to. */
  to?: number;
  /** How much of the wood and metal above the note there is. */
  bright?: number;
}

const CUES: Record<Cue, { seconds: number; notes: Note[] }> = {
  ask: { seconds: 1, notes: [{ at: 0, hz: D, ring: 0.5, gain: 0.5 }, { at: 0.13, hz: D * FIFTH, ring: 0.6, gain: 0.45 }] },
  "ask-high": {
    seconds: 1.3,
    notes: [
      { at: 0, hz: D / 2, ring: 0.8, gain: 0.55, shake: 9, bright: 1.5 },
      { at: 0, hz: (D / 2) * FIFTH, ring: 0.8, gain: 0.35, shake: 9, bright: 1.5 },
      { at: 0.16, hz: (D / 2) * FIFTH * 1.0595, ring: 0.8, gain: 0.32, shake: 13, bright: 1.5 },
    ],
  },
  allowed: { seconds: 1.2, notes: [{ at: 0, hz: D, ring: 0.35, gain: 0.4 }, { at: 0.08, hz: D * FIFTH, ring: 0.45, gain: 0.42 }, { at: 0.16, hz: D * 2, ring: 0.8, gain: 0.5 }] },
  always: {
    seconds: 1.6,
    notes: [0, 1].flatMap((lap) => [
      { at: lap * 0.36, hz: D, ring: 0.3, gain: 0.34 },
      { at: lap * 0.36 + 0.09, hz: D * FIFTH, ring: 0.35, gain: 0.36 },
      { at: lap * 0.36 + 0.18, hz: D * 2, ring: lap ? 0.8 : 0.35, gain: 0.42 },
    ]),
  },
  denied: { seconds: 0.8, notes: [{ at: 0, hz: D, ring: 0.16, gain: 0.5, bright: 0.4 }, { at: 0.12, hz: D / FIFTH, ring: 0.28, gain: 0.55, to: D / FIFTH / 1.06, bright: 0.4 }] },
  tick: { seconds: 0.08, notes: [{ at: 0, hz: D * 4, ring: 0.014, gain: 0.35, attack: 0.001 }] },
};

export const CUE_NAMES = Object.keys(CUES) as Cue[];

/** A cue as sound, from -1 to 1. A struck bar: the note, then quieter ones above it that die away sooner. */
export function render(cue: Cue, rate = RATE): Float32Array {
  const { seconds, notes } = CUES[cue];
  const out = new Float32Array(Math.round(seconds * rate));
  for (const note of notes) {
    const attack = note.attack ?? 0.006;
    const bright = note.bright ?? 1;
    for (const [times, loud, fade] of [[1, 1, 1], [2, 0.22 * bright, 0.6], [3, 0.1 * bright, 0.4], [5.4, 0.05 * bright, 0.16]] as const) {
      let turn = 0;
      for (let i = Math.round(note.at * rate); i < out.length; i++) {
        const t = i / rate - note.at;
        const hz = note.to ? note.to + (note.hz - note.to) * Math.exp(-t * 14) : note.hz;
        turn += (hz * times * Math.PI * 2) / rate;
        const shake = note.shake ? 0.62 + 0.38 * Math.cos(t * note.shake * Math.PI * 2) : 1;
        out[i]! += Math.sin(turn) * note.gain * loud * shake * Math.min(1, t / attack) * Math.exp(-t / (note.ring * fade * 0.42));
      }
    }
  }
  // Ends at silence, and no louder than it should be.
  const tail = Math.min(out.length, Math.round(0.05 * rate));
  for (let i = 0; i < tail; i++) out[out.length - 1 - i]! *= i / tail;
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return peak > 0.7 ? out.map((v) => (v * 0.7) / peak) : out;
}

/** Sound as a WAV file: one channel, 16 bits. */
export function wav(samples: Float32Array, rate = RATE): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true));
  return bytes;
}

/** Each cue's notes as touches: when, how strong and how sharp (0 to 1), and for how long if it's more than a tap. */
export interface Touch { at: number; strength: number; sharp: number; lasts?: number }

export const TOUCHES: Record<Cue, Touch[]> = {
  ask: [{ at: 0, strength: 0.5, sharp: 0.4 }, { at: 0.13, strength: 0.7, sharp: 0.5 }],
  "ask-high": [{ at: 0, strength: 1, sharp: 0.9 }, { at: 0.05, strength: 0.6, sharp: 0.2, lasts: 0.35 }, { at: 0.5, strength: 1, sharp: 0.9 }],
  allowed: [{ at: 0, strength: 0.4, sharp: 0.3 }, { at: 0.08, strength: 0.6, sharp: 0.5 }, { at: 0.16, strength: 1, sharp: 0.7 }],
  always: [0, 0.36].flatMap((t) => [{ at: t, strength: 0.4, sharp: 0.3 }, { at: t + 0.09, strength: 0.6, sharp: 0.5 }, { at: t + 0.18, strength: 0.9, sharp: 0.7 }]),
  denied: [{ at: 0, strength: 0.7, sharp: 0.1 }, { at: 0.12, strength: 0.9, sharp: 0.05 }],
  tick: [{ at: 0, strength: 0.35, sharp: 1 }],
};

/** For iOS: a Core Haptics pattern (AHAP). */
export function ahap(cue: Cue): string {
  const Pattern = TOUCHES[cue].map((t) => ({
    Event: {
      Time: t.at,
      EventType: t.lasts ? "HapticContinuous" : "HapticTransient",
      ...(t.lasts ? { EventDuration: t.lasts } : {}),
      EventParameters: [{ ParameterID: "HapticIntensity", ParameterValue: t.strength }, { ParameterID: "HapticSharpness", ParameterValue: t.sharp }],
    },
  }));
  return `${JSON.stringify({ Version: 1, Metadata: { Project: "okayed", Description: cue }, Pattern }, null, 2)}\n`;
}

/** For Android's VibrationEffect.createWaveform (milliseconds, and strengths to 255, starting with the wait it expects). The web's navigator.vibrate takes `timings.slice(1)`. */
export function waveform(cue: Cue): { timings: number[]; amplitudes: number[] } {
  const timings = [0];
  const amplitudes = [0];
  let at = 0;
  for (const t of TOUCHES[cue]) {
    const start = Math.round(t.at * 1000);
    const lasts = Math.round((t.lasts ?? 0.012 + 0.02 * t.strength) * 1000);
    if (timings.length > 1) {
      timings.push(Math.max(1, start - at));
      amplitudes.push(0);
    }
    timings.push(lasts);
    amplitudes.push(Math.round(t.strength * 255));
    at = Math.max(at, start) + lasts;
  }
  return { timings, amplitudes };
}
