import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const execute = promisify(execFile);
const script = join(process.cwd(), "scripts/prepare-sprite.mjs");
let directory: string;

async function forEachSequential<T>(
  items: readonly T[],
  action: (item: T) => Promise<void>,
  index = 0,
) {
  if (index >= items.length) return;
  await action(items[index]);
  return forEachSequential(items, action, index + 1);
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "cursed-sprite-test-"));
  await forEachSequential(
    [
      ["Idle", 9, 2],
      ["Walking", 8, 3],
    ] as const,
    async ([animation, count, step]) => {
      const folder = join(directory, animation);
      await mkdir(folder);
      await forEachSequential(
        Array.from({ length: count }, (_, index) => index),
        async (index) => {
          const number = index * step;
          const rectangle = await sharp({
            create: {
              width: 20,
              height: 40,
              channels: 4,
              background: number === 2 ? "#0000ffff" : "#ff0000ff",
            },
          })
            .png()
            .toBuffer();
          await sharp({
            create: { width: 100, height: 100, channels: 4, background: "#00000000" },
          })
            .composite([{ input: rectangle, left: number === 2 ? 35 : 30, top: 20 }])
            .png()
            .toFile(join(folder, `character_${animation}_${String(number).padStart(3, "0")}.png`));
        },
      );
    },
  );
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

describe("sprite preparation", () => {
  it("uses a shared crop to enlarge artwork without erasing frame-to-frame movement", async () => {
    const output = join(directory, "sprite.webp");
    await execute(process.execPath, [script, directory, output]);
    const metadata = await sharp(output).metadata();
    expect([metadata.width, metadata.height, metadata.hasAlpha]).toEqual([816, 48, true]);

    const bounds = async (frame: number) => {
      const { data, info } = await sharp(output)
        .extract({ left: frame * 48, top: 0, width: 48, height: 48 })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      let left = 48;
      let top = 48;
      let bottom = -1;
      for (let y = 0; y < 48; y++) {
        for (let x = 0; x < 48; x++) {
          if (data[(y * 48 + x) * info.channels + 3] <= 16) continue;
          left = Math.min(left, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
      return { left, top, height: bottom - top + 1 };
    };
    const first = await bounds(0);
    const next = await bounds(1);
    expect(first.height).toBeGreaterThanOrEqual(40);
    expect(next.height).toBe(first.height);
    expect(next.top).toBe(first.top);
    expect(next.left - first.left).toBeGreaterThanOrEqual(4);
  });

  it("reports missing required frames rather than producing an incomplete strip", async () => {
    await unlink(join(directory, "Walking/character_Walking_021.png"));
    await expect(
      execute(process.execPath, [script, directory, join(directory, "bad.webp")]),
    ).rejects.toThrow(/Missing frame 21/);
  });
});
