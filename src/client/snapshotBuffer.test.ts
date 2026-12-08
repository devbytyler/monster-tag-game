import { describe, expect, it } from "vitest";
import { createSnapshotBuffer, interpolatePosition } from "./snapshotBuffer";

describe("snapshot playback", () => {
  it("uses the last received state immediately when history is disabled", () => {
    const buffer = createSnapshotBuffer<number>(false);
    buffer.push(1, 100, 0);
    buffer.push(2, 220, 33);
    expect(buffer.sample(220)).toEqual({ from: 2, to: 2, progress: 0 });
    expect(buffer.latest).toBe(2);
  });

  it("plays evenly spaced motion through late and bunched deliveries", () => {
    const buffer = createSnapshotBuffer<{ x: number; y: number }>();
    buffer.push({ x: 0, y: 0 }, 100, 0);
    buffer.push({ x: 33, y: 0 }, 133, 33);
    buffer.push({ x: 66, y: 0 }, 257, 66);
    buffer.push({ x: 99, y: 0 }, 258, 99);
    buffer.push({ x: 132, y: 0 }, 259, 132);

    for (const [now, expectedX] of [
      [260, 26.667],
      [276, 42.667],
      [292, 58.667],
      [308, 74.667],
    ]) {
      const sample = buffer.sample(now);
      if (!sample) throw new Error("Missing playback sample");
      expect(interpolatePosition(sample.from, sample.to, sample.progress).x).toBeCloseTo(expectedX);
    }
    expect(buffer.latest?.x).toBe(132);
  });

  it("holds the last position on a stall and resets cleanly between matches", () => {
    const buffer = createSnapshotBuffer<number>();
    buffer.push(1, 100, 0);
    buffer.push(2, 133, 33);
    expect(buffer.sample(500)).toEqual({ from: 2, to: 2, progress: 0 });

    buffer.clear();
    expect(buffer.latest).toBeNull();
    expect(buffer.sample(600)).toBeNull();
    buffer.push(10, 620, 0);
    buffer.push(11, 654, 33);
    expect(buffer.sample(670)).toEqual({ from: 10, to: 10, progress: 0 });
  });
});
