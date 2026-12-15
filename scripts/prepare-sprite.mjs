import { readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import sharp from "sharp";

const frameSize = 48;
const artworkSize = 42;
const animations = [
  { directory: "Idle", count: 9, step: 2 },
  { directory: "Walking", count: 8, step: 3 },
];

async function forEachSequential(items, action, index = 0) {
  if (index >= items.length) return;
  await action(items[index], index);
  return forEachSequential(items, action, index + 1);
}

async function selectedFrames(sequenceDirectory) {
  const frames = [];
  await forEachSequential(animations, async ({ directory, count, step }) => {
    const folder = join(sequenceDirectory, directory);
    const files = await readdir(folder);
    const numbered = new Map();
    for (const file of files) {
      const match = /_(\d+)\.png$/i.exec(file);
      if (!match) continue;
      const number = Number(match[1]);
      if (numbered.has(number)) throw new Error(`Duplicate frame ${number} in ${folder}`);
      numbered.set(number, join(folder, file));
    }
    for (let index = 0; index < count; index++) {
      const number = index * step;
      const file = numbered.get(number);
      if (!file) throw new Error(`Missing frame ${number} in ${folder}`);
      frames.push(file);
    }
  });
  return frames;
}

async function artworkBounds(frames) {
  let width;
  let height;
  let left = Infinity;
  let top = Infinity;
  let right = -1;
  let bottom = -1;
  await forEachSequential(frames, async (file) => {
    const { data, info } = await sharp(file)
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (width === undefined) {
      width = info.width;
      height = info.height;
    } else if (info.width !== width || info.height !== height) {
      throw new Error(`Frame dimensions differ: ${file}`);
    }
    let visible = false;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * info.channels + info.channels - 1] === 0) continue;
        visible = true;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
    if (!visible) throw new Error(`Frame is completely transparent: ${file}`);
  });
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

async function main() {
  const [sequenceDirectory, output, portraitOutput, ...extra] = process.argv.slice(2);
  if (
    !sequenceDirectory ||
    !output ||
    extra.length ||
    extname(output).toLowerCase() !== ".webp" ||
    (portraitOutput && extname(portraitOutput).toLowerCase() !== ".webp") ||
    portraitOutput === output
  ) {
    throw new Error(
      "Usage: node scripts/prepare-sprite.mjs <PNG Sequences directory> <output.webp> [portrait.webp]",
    );
  }

  const frames = await selectedFrames(sequenceDirectory);
  const bounds = await artworkBounds(frames);
  const scale = artworkSize / Math.max(bounds.width, bounds.height);
  const width = Math.max(1, Math.round(bounds.width * scale));
  const height = Math.max(1, Math.round(bounds.height * scale));
  const left = Math.floor((frameSize - width) / 2);
  const top = Math.floor((frameSize - height) / 2);

  const images = await Promise.all(
    frames.map(async (file, index) => ({
      input: await sharp(file).extract(bounds).resize(width, height).png().toBuffer(),
      left: index * frameSize + left,
      top,
    })),
  );
  await sharp({
    create: {
      width: frameSize * frames.length,
      height: frameSize,
      channels: 4,
      background: "#00000000",
    },
  })
    .composite(images)
    .webp({ lossless: true })
    .toFile(output);
  console.log(
    `Created ${output}: ${frames.length} frames, artwork fits ${artworkSize}×${artworkSize}.`,
  );
  if (portraitOutput) {
    await sharp(frames[0])
      .extract(bounds)
      .resize(224, 224, { fit: "contain", background: "#00000000" })
      .extend({ top: 16, bottom: 16, left: 16, right: 16, background: "#00000000" })
      .webp({ quality: 90, alphaQuality: 100 })
      .toFile(portraitOutput);
    console.log(`Created ${portraitOutput}: 256×256 portrait from source artwork.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
