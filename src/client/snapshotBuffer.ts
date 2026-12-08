import { TICK_RATE, type Position } from "../shared/arena";

const PLAYBACK_DELAY_MS = (4 * 1000) / TICK_RATE;
const MAX_SAMPLES = TICK_RATE;

export function createSnapshotBuffer<T>(retainHistory = true) {
  const samples: { state: T; time: number; offset: number }[] = [];
  let usesServerTime = false;
  let playbackTime = -Infinity;
  let offset = Infinity;
  const newest = () => samples[samples.length - 1];

  function clear() {
    samples.length = 0;
    playbackTime = -Infinity;
    offset = Infinity;
  }

  return {
    get latest(): T | null {
      return newest()?.state ?? null;
    },
    clear,
    push(state: T, receivedAt: number, elapsedMs?: number) {
      const time = elapsedMs ?? receivedAt;
      if (!retainHistory) {
        offset = receivedAt - time;
        samples[0] = { state, time, offset };
        return;
      }
      const previous = newest();
      if (previous && (usesServerTime !== (elapsedMs !== undefined) || time < previous.time)) {
        clear();
      }
      usesServerTime = elapsedMs !== undefined;
      if (newest()?.time === time) samples.pop();
      samples.push({ state, time, offset: receivedAt - time });
      if (samples.length > MAX_SAMPLES) samples.shift();
      // Use the least-delayed recent packet to align the server and client clocks.
      offset = samples.reduce((best, sample) => Math.min(best, sample.offset), Infinity);
    },
    sample(now: number) {
      const first = samples[0];
      const last = newest();
      if (!first || !last) return null;

      playbackTime = Math.min(last.time, Math.max(playbackTime, now - offset - PLAYBACK_DELAY_MS));
      if (playbackTime === last.time) return { from: last.state, to: last.state, progress: 0 };
      for (let i = samples.length - 1; i > 0; i--) {
        const from = samples[i - 1];
        const to = samples[i];
        if (playbackTime >= from.time) {
          return {
            from: from.state,
            to: to.state,
            progress: (playbackTime - from.time) / (to.time - from.time),
          };
        }
      }
      return { from: first.state, to: first.state, progress: 0 };
    },
  };
}

export function interpolatePosition(from: Position, to: Position, progress: number): Position {
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  };
}
