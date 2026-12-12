import { SOUND_RECIPES } from "./sound-recipes.js";
import { isSoundEnabled } from "./sound-settings.js";

export type SoundName =
  | "reveal"
  | "flag"
  | "bomb"
  | "your-turn"
  | "win"
  | "lose"
  | "chat-sent"
  | "chat-received"
  | "resign";

interface SegmentBase {
  durationMs: number;
  gain: number;
  /** Start offset from the sound's start; omitted means right after the previous segment. */
  offsetMs?: number;
  /** Linear fade-in from silence. Defaults to 5 ms. */
  attackMs?: number;
  /** Fade-out shape. Defaults to exponential. */
  decay?: "linear" | "exponential";
}

export interface ToneSegment extends SegmentBase {
  kind: "tone";
  wave: OscillatorType;
  startHz: number;
  endHz: number;
}

export interface NoiseSegment extends SegmentBase {
  kind: "noise";
  filter: { type: BiquadFilterType; startHz: number; endHz: number; q?: number };
}

export type SoundSegment = ToneSegment | NoiseSegment;

export interface SoundRecipe {
  segments: SoundSegment[];
}

export interface SoundPlayer {
  play(name: SoundName): void;
}

const NO_OP_PLAYER: SoundPlayer = { play: () => {} };
const DEFAULT_ATTACK_MS = 5;
// Exponential ramps cannot reach 0, so they end at this level (-80 dB).
const SILENT_GAIN = 0.0001;
// Lets the stop land after the last envelope sample instead of clipping it.
const STOP_PADDING_S = 0.02;
const NOISE_BUFFER_SECONDS = 1;

// One white-noise buffer per context; looped sources cover any segment length.
const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>();

const getNoiseBuffer = (context: AudioContext): AudioBuffer => {
  const cached = noiseBuffers.get(context);
  if (cached) {
    return cached;
  }
  const length = Math.ceil(NOISE_BUFFER_SECONDS * context.sampleRate);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    samples[i] = Math.random() * 2 - 1;
  }
  noiseBuffers.set(context, buffer);
  return buffer;
};

// Linear attack from silence to `gain`, then a decay that ends exactly at the segment end.
const applyEnvelope = (param: AudioParam, segment: SoundSegment, startAt: number): void => {
  const durationS = segment.durationMs / 1000;
  const attackS = Math.min(segment.attackMs ?? DEFAULT_ATTACK_MS, segment.durationMs) / 1000;
  const exponential = (segment.decay ?? "exponential") === "exponential";
  if (attackS > 0) {
    param.setValueAtTime(exponential ? SILENT_GAIN : 0, startAt);
    param.linearRampToValueAtTime(segment.gain, startAt + attackS);
  } else {
    param.setValueAtTime(segment.gain, startAt);
  }
  if (attackS >= durationS) {
    return;
  }
  if (exponential) {
    param.exponentialRampToValueAtTime(SILENT_GAIN, startAt + durationS);
  } else {
    param.linearRampToValueAtTime(0, startAt + durationS);
  }
};

// Exponential, so equal times give equal musical intervals.
const applySweep = (
  param: AudioParam,
  { startHz, endHz }: { startHz: number; endHz: number },
  startAt: number,
  durationS: number
): void => {
  if (!(startHz > 0 && endHz > 0)) {
    throw new RangeError(`Frequencies must be positive: ${startHz}, ${endHz}`);
  }
  param.setValueAtTime(startHz, startAt);
  if (endHz !== startHz) {
    param.exponentialRampToValueAtTime(endHz, startAt + durationS);
  }
};

interface SegmentSource {
  source: AudioScheduledSourceNode;
  output: AudioNode;
  frequency: AudioParam;
  q?: AudioParam;
}

const prepareTone = (context: AudioContext, segment: ToneSegment): SegmentSource => {
  const oscillator = context.createOscillator();
  oscillator.type = segment.wave;
  return { source: oscillator, output: oscillator, frequency: oscillator.frequency };
};

const prepareNoise = (context: AudioContext, segment: NoiseSegment): SegmentSource => {
  const source = context.createBufferSource();
  source.buffer = getNoiseBuffer(context);
  source.loop = true;
  const filter = context.createBiquadFilter();
  filter.type = segment.filter.type;
  source.connect(filter);
  return { source, output: filter, frequency: filter.frequency, q: filter.Q };
};

const prepareSegment = (context: AudioContext, segment: SoundSegment) => {
  const prepared =
    segment.kind === "tone" ? prepareTone(context, segment) : prepareNoise(context, segment);
  const envelope = context.createGain();
  prepared.output.connect(envelope);
  envelope.connect(context.destination);
  prepared.source.onended = () => envelope.disconnect();
  return { ...prepared, envelope };
};

export const createSoundPlayer = (
  recipes: Record<SoundName, SoundRecipe> = SOUND_RECIPES
): SoundPlayer => {
  if (typeof window === "undefined" || !("AudioContext" in window)) {
    return NO_OP_PLAYER;
  }
  const AudioContextClass = window.AudioContext;
  // Created on the first play. Only the toggle path is inside a user gesture;
  // after a refresh the first play comes from an effect and the context starts suspended.
  let context: AudioContext | null = null;
  // While the context is not running, currentTime is frozen, so scheduling would queue
  // every sound at the same instant. Keep only the latest request and play it on resume.
  let pending: SoundName | null = null;

  const schedule = (ctx: AudioContext, name: SoundName): void => {
    const segments = recipes[name].segments.map((segment) => ({
      segment,
      ...prepareSegment(ctx, segment)
    }));
    const origin = ctx.currentTime;
    let cursorMs = 0;
    for (const { segment, source, frequency, q, envelope } of segments) {
      const startMs = segment.offsetMs ?? cursorMs;
      const startAt = origin + startMs / 1000;
      const sweep = segment.kind === "tone" ? segment : segment.filter;
      if (segment.kind === "noise" && segment.filter.q !== undefined) {
        q?.setValueAtTime(segment.filter.q, startAt);
      }
      applySweep(frequency, sweep, startAt, segment.durationMs / 1000);
      applyEnvelope(envelope.gain, segment, startAt);
      source.start(startAt);
      source.stop(startAt + segment.durationMs / 1000 + STOP_PADDING_S);
      cursorMs = startMs + segment.durationMs;
    }
  };

  // Called on every request while not running. A resume() made outside a user gesture can
  // stay pending forever under the autoplay policy, so a later call inside a gesture must
  // be allowed to retry; that call also settles the older pending promises. All handlers
  // then run, but the first one takes `pending` and the rest find nothing to play.
  const resumeAndPlayPending = (ctx: AudioContext): void => {
    void ctx
      .resume()
      .then(() => {
        const name = pending;
        pending = null;
        // Muting while the resume was pending must cancel the deferred sound.
        if (name && isSoundEnabled()) {
          schedule(ctx, name);
        }
      })
      .catch(() => {
        pending = null;
      });
  };

  return {
    play(name) {
      context ??= new AudioContextClass();
      if (context.state !== "running") {
        pending = name;
        resumeAndPlayPending(context);
        return;
      }
      schedule(context, name);
    }
  };
};

let sharedPlayer: SoundPlayer | null = null;

export const getSoundPlayer = (): SoundPlayer => {
  sharedPlayer ??= createSoundPlayer();
  return sharedPlayer;
};
