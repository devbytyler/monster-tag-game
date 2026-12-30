import { Howl, Howler } from "howler";

type Wave = "sine" | "square" | "triangle" | "sawtooth" | "noise";
/** Waveform, starting pitch, ending pitch and length in seconds. */
type Note = readonly [wave: Wave, fromHz: number, toHz: number, seconds: number];

// The effects are synthesized from these notes, so there are no audio files to ship.
const EFFECTS = {
  click: [["sine", 700, 500, 0.05]],
  join: [
    ["sine", 440, 440, 0.08],
    ["sine", 660, 660, 0.12],
  ],
  ready: [
    ["square", 392, 392, 0.14],
    ["square", 392, 392, 0.14],
    ["square", 523, 523, 0.25],
  ],
  go: [["square", 659, 988, 0.35]],
  tick: [["sine", 1000, 1000, 0.08]],
  cursed: [
    ["sawtooth", 220, 110, 0.22],
    ["sawtooth", 147, 55, 0.4],
  ],
  tag: [["triangle", 330, 660, 0.12]],
  hurt: [
    ["noise", 0, 0, 0.08],
    ["square", 180, 80, 0.18],
  ],
  eliminated: [["sawtooth", 440, 60, 0.6]],
  pickup: [
    ["square", 660, 660, 0.06],
    ["square", 990, 990, 0.1],
  ],
  revive: [
    ["sine", 523, 523, 0.18],
    ["sine", 659, 659, 0.22],
    ["triangle", 784, 784, 0.35],
    ["sine", 1047, 1047, 0.55],
  ],
  snare: [["sawtooth", 240, 90, 0.25]],
  escape: [["triangle", 300, 900, 0.18]],
  spawn: [["sawtooth", 70, 150, 0.4]],
  crown: [
    ["triangle", 523, 523, 0.1],
    ["triangle", 659, 659, 0.1],
    ["triangle", 784, 784, 0.1],
    ["triangle", 1047, 1047, 0.3],
  ],
  roundOver: [
    ["triangle", 523, 523, 0.15],
    ["triangle", 392, 392, 0.3],
  ],
  victory: [
    ["square", 523, 523, 0.14],
    ["square", 523, 523, 0.14],
    ["square", 659, 659, 0.14],
    ["square", 784, 784, 0.2],
    ["square", 1047, 1047, 0.5],
  ],
  gameOver: [
    ["triangle", 392, 392, 0.2],
    ["triangle", 330, 330, 0.2],
    ["triangle", 262, 262, 0.2],
    ["triangle", 196, 196, 0.5],
  ],
  // One "lub-dub" and a rest; looped, it beats 150 times a minute.
  heartbeat: [
    ["triangle", 110, 55, 0.09],
    ["sine", 0, 0, 0.05],
    ["triangle", 90, 45, 0.09],
    ["sine", 0, 0, 0.17],
  ],
} satisfies Record<string, readonly Note[]>;

export type SoundName = keyof typeof EFFECTS;

const SAMPLE_RATE = 22_050;
const MUTE_KEY = "cursed-muted";
const effects = new Map<SoundName, Howl>();

function waveValue(wave: Wave, phase: number): number {
  const cycle = phase % 1;
  switch (wave) {
    case "sine":
      return Math.sin(2 * Math.PI * cycle);
    case "triangle":
      return 1 - 4 * Math.abs(cycle - 0.5);
    case "square":
      return cycle < 0.5 ? 0.4 : -0.4;
    case "sawtooth":
      return cycle - 0.5;
    case "noise":
      return Math.random() * 2 - 1;
  }
}

function synthesize(notes: readonly Note[]): string {
  const samples: number[] = [];
  for (const [wave, fromHz, toHz, seconds] of notes) {
    const length = Math.round(seconds * SAMPLE_RATE);
    const attack = SAMPLE_RATE * 0.005;
    let phase = 0;
    for (let index = 0; index < length; index++) {
      const progress = index / length;
      phase += (fromHz + (toHz - fromHz) * progress) / SAMPLE_RATE;
      const envelope = Math.min(1, index / attack) * (1 - progress);
      samples.push(waveValue(wave, phase) * envelope);
    }
  }
  return toWavDataUri(samples);
}

/** Encodes mono samples between -1 and 1 as a 16-bit WAV. */
function toWavDataUri(samples: readonly number[]): string {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      view.setUint8(offset + index, value.charCodeAt(index));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, sample * 32_767, true));
  let binary = "";
  for (const byte of new Uint8Array(view.buffer)) binary += String.fromCharCode(byte);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

/**
 * Plays a sound effect, building it on first use.
 *
 * @example
 * playSound("pickup");
 */
export function playSound(name: SoundName): void {
  if (typeof window === "undefined" || isMuted()) return;
  loadSound(name).play();
}

/**
 * Repeats a sound effect until the returned function is called.
 *
 * @example
 * const stop = loopSound("heartbeat");
 * stop();
 */
export function loopSound(name: SoundName): () => void {
  const effect = loadSound(name);
  // Muting through Howler lets a running loop be silenced and restored.
  Howler.mute(isMuted());
  effect.loop(true);
  const id = effect.play();
  return () => {
    effect.stop(id);
  };
}

function loadSound(name: SoundName): Howl {
  let effect = effects.get(name);
  if (!effect) {
    const volume = name === "heartbeat" ? 0.7 : 0.35;
    effect = new Howl({ src: [synthesize(EFFECTS[name])], format: ["wav"], volume });
    effects.set(name, effect);
  }
  return effect;
}

let muted: boolean | undefined;

/**
 * Reports the saved mute preference.
 *
 * @example
 * isMuted(); // false until the player turns sound off
 */
export function isMuted(): boolean {
  if (muted === undefined) {
    try {
      muted = globalThis.localStorage?.getItem(MUTE_KEY) === "true";
    } catch {
      muted = false;
    }
  }
  return muted;
}

/**
 * Silences or restores every sound and remembers the choice.
 *
 * @example
 * setMuted(true);
 */
export function setMuted(value: boolean): void {
  muted = value;
  Howler.mute(value);
  try {
    globalThis.localStorage?.setItem(MUTE_KEY, String(value));
  } catch {
    // Storage can be blocked; the choice then lasts for this visit only.
  }
}

/**
 * Adds click sounds to every button and dropdown, returning a cleanup function.
 *
 * @example
 * useEffect(() => installUiSounds(document), []);
 */
export function installUiSounds(root: Document): () => void {
  const onClick = (event: Event) => {
    const button = event.target instanceof Element ? event.target.closest("button") : null;
    if (button && !button.disabled) playSound("click");
  };
  const onChange = (event: Event) => {
    if (event.target instanceof HTMLSelectElement) playSound("click");
  };
  // Capture, so buttons that unmount themselves are still heard.
  root.addEventListener("click", onClick, true);
  root.addEventListener("change", onChange, true);
  return () => {
    root.removeEventListener("click", onClick, true);
    root.removeEventListener("change", onChange, true);
  };
}
