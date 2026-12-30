import {
  Assets,
  autoDetectRenderer,
  Container,
  FillGradient,
  Graphics,
  Sprite,
  Text,
} from "pixi.js";
import type { Texture } from "pixi.js";
import {
  ARENA_HEIGHT,
  ARENA_SIDE_WALL,
  ARENA_TILE_WALL,
  ARENA_WIDTH,
  type Position,
} from "../shared/arena";
import { characterBounds, DEFAULT_CHARACTER_SIZE } from "../shared/character";
import { enemyCollisionShape, type EnemyImpact } from "../shared/enemy";
import { DEFAULT_GAME_CONFIG } from "../shared/game";
import { mineField, minions, speedDemon, tutorialLevels } from "../shared/levels";
import { createArenaMods, type ArenaMod } from "../shared/mod";
import { PLAYER_RADIUS, PLAYER_SPEED } from "../shared/player";
import { PLAYER_SKINS, type PlayerSkin } from "../shared/playerSkins";
import { loadCharacterPreview } from "./characterPreview";
import { enemySkins } from "./enemySkins";
import { getModAppearance, modSprites } from "./modAppearance";
import potionBaseUrl from "./assets/potion-base.webp";
import potionTintUrl from "./assets/potion-tint.webp";
import arenaBackgroundUrl from "./assets/catacomb-arena.webp";
import { createVelocityTrail } from "./velocityTrail";
import { TARGET_CUE_MS } from "./targetCues";
import type { CollectionCue } from "./GameCanvas";

const MARKER_RADIUS = 7;
const MYSTERY_BOX_SIZE = 21;
const IMPACT_RADIUS = 5;
const SHIELD_RADIUS = 13;
const PLAYER_LABEL_OFFSET = 12;
const NAMEPLATE_STYLE = {
  fill: 0xffffff,
  stroke: { color: 0x09090b, width: 1 },
  fontFamily: "sans-serif",
  fontSize: 6,
};
const CURSE_PULSE_MS = 2000;
const CURSE_THREAT_DISTANCE = 300;
const ARENA_LABEL =
  "Game arena. Each visible player is labeled with their name. Your invisible player appears translucent; invisible opponents and enemies are hidden unless you have All-Seeing, which reveals invisible characters and mystery box contents through a translucent box. Without player sprites, your player is red and other players are blue. The cursed player glows amber and sees a steady pulsing red arena boundary that tightens as an enemy approaches. Shielded characters are surrounded by a blue bubble. Enemies appear as monsters or purple dots, with exclamation marks when they acquire a target. Red outlines show enemy hit areas; a white circle shows yours. Hits require five arena pixels of overlap. Haste pickups are lightning bolts, snare pickups are traps, health pickups are red hearts, shield pickups are blue shields, invisibility pickups are purple cloaks, All-Seeing pickups are eyes, magnetism pickups are magnets, disorientation pickups are mushrooms, and hidden pickups are mystery boxes.";

interface PositionedMarker {
  id: string;
  position: Position;
}

interface PlayerMarker extends PositionedMarker {
  size: number;
  name: string;
  skin?: PlayerSkin;
  isLocal: boolean;
  isCursed: boolean;
  shielded: boolean;
  visible: boolean;
  velocity: number;
  respawnVersion: number;
}

interface EnemyMarker extends PositionedMarker {
  size: number;
  name: string;
  visible: boolean;
  shielded?: boolean;
}

type CharacterPreview = Awaited<ReturnType<typeof loadCharacterPreview>>;

async function loadPreview(name: Parameters<typeof loadCharacterPreview>[0]) {
  return loadCharacterPreview(name).catch((error: unknown) => {
    console.warn(`Could not load the ${name} preview.`, error);
    return null;
  });
}

function createCurse(gradient: FillGradient) {
  const glow = new Graphics().circle(0, 0, 16).fill(gradient);
  const sparks = [
    new Graphics().circle(0, 0, 0.9).fill(0xffc267),
    new Graphics().circle(0, 0, 0.75).fill(0xffa753),
  ];
  const container = new Container();
  container.addChild(glow, ...sparks);

  return {
    container,
    update(now: number, reducedMotion: boolean) {
      const phase = (now % CURSE_PULSE_MS) / CURSE_PULSE_MS;
      glow.alpha = reducedMotion ? 0.7 : 0.7 - 0.2 * Math.cos(phase * 2 * Math.PI);
      for (const [index, spark] of sparks.entries()) {
        spark.visible = !reducedMotion;
        if (reducedMotion) continue;

        const progress = (phase + index / 2) % 1;
        const side = index === 0 ? -1 : 1;
        spark.position.set(side * (10 + 3 * progress), 5 - 24 * progress);
        spark.alpha = 0.9 * Math.sin(progress * Math.PI);
      }
    },
  };
}

function createShield() {
  return new Graphics()
    .circle(0, 0, SHIELD_RADIUS)
    .fill({ color: 0x60a5fa, alpha: 0.09 })
    .stroke({ color: 0x60a5fa, width: 1, alpha: 0.64 });
}

function createPlayerMarker(
  player: Pick<PlayerMarker, "name" | "skin">,
  getSkin: (skin: PlayerSkin | undefined) => CharacterPreview,
  curseGlow: FillGradient,
) {
  let currentSkin = player.skin;
  const preview = getSkin(currentSkin)?.create();
  const trail = new Graphics();
  const trailPath = createVelocityTrail();
  let renderedTrail: readonly Position[] | null = null;
  let trailDisabled = false;
  const body = new Graphics().circle(0, 0, MARKER_RADIUS).fill(0xffffff);
  body.visible = !preview;
  const character = new Container();
  character.addChild(body);
  if (preview) character.addChild(preview.sprite);
  const shield = createShield();
  const curse = createCurse(curseGlow);
  const label = new Text({
    text: player.name,
    style: NAMEPLATE_STYLE,
    resolution: 2,
    anchor: { x: 0.5, y: 0 },
  });
  const container = new Container();
  container.addChild(trail, curse.container, character, shield, label);
  return Object.assign(container, {
    body,
    shield,
    curse,
    character,
    preview,
    label,
    setSkin(skin: PlayerSkin | undefined) {
      if (skin === currentSkin) return;
      currentSkin = skin;
      if (this.preview) {
        character.removeChild(this.preview.sprite);
        this.preview.sprite.destroy();
      }
      this.preview = getSkin(skin)?.create();
      body.visible = !this.preview;
      if (this.preview) character.addChild(this.preview.sprite);
      this.resetTrail();
    },
    resetTrail() {
      trailPath.reset();
      if (renderedTrail?.length) trail.clear();
      renderedTrail = null;
    },
    updateTrail(player: PlayerMarker, now: number, reducedMotion: boolean) {
      if (reducedMotion) {
        if (!trailDisabled) this.resetTrail();
        trailDisabled = true;
        return;
      }
      trailDisabled = false;
      const points = trailPath.update(player.position, player.velocity, player.respawnVersion, now);
      if (points === renderedTrail) return;
      if (!points.length) {
        if (renderedTrail?.length) trail.clear();
        renderedTrail = points;
        return;
      }
      trail.clear();
      renderedTrail = points;
      let total = 0;
      for (let index = 1; index < points.length; index++) {
        total += Math.hypot(
          points[index].x - points[index - 1].x,
          points[index].y - points[index - 1].y,
        );
      }
      let traveled = 0;
      for (let index = 1; index < points.length; index++) {
        const from = points[index - 1];
        const to = points[index];
        const progress = traveled / total;
        trail
          .moveTo(from.x - player.position.x, from.y - player.position.y)
          .lineTo(to.x - player.position.x, to.y - player.position.y)
          .stroke({
            color: 0xffffff,
            alpha: 0.28 * (1 - progress),
            width: 4 - 3 * progress,
            cap: "round",
          });
        traveled += Math.hypot(to.x - from.x, to.y - from.y);
      }
    },
  });
}

function createEnemyMarker(name: string, getSkin: (name: string) => CharacterPreview) {
  let currentName = name;
  let preview = getSkin(name)?.create();
  let body: Container =
    preview?.sprite ?? new Graphics().circle(0, 0, MARKER_RADIUS).fill(0xc084fc);
  const alert = new Text({
    text: "!!",
    style: {
      fill: 0xffe45c,
      stroke: { color: 0x4a1908, width: 2 },
      fontFamily: "sans-serif",
      fontSize: 14,
      fontWeight: "bold",
    },
    resolution: 2,
    anchor: 0.5,
  });
  alert.visible = false;
  const container = new Container();
  const figure = new Container();
  const shield = createShield();
  const boundary = new Graphics();
  let boundarySize = 0;
  const updateBoundary = (size: number) => {
    if (boundarySize === size) return;
    boundarySize = size;
    const { halfWidth, halfHeight, radius } = enemyCollisionShape(size);
    boundary
      .clear()
      .roundRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2, radius)
      .stroke({ color: 0x09090b, width: 3, alpha: 0.9 });
    boundary
      .roundRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2, radius)
      .stroke({ color: 0xff5d4c, width: 1.5 });
  };
  updateBoundary(DEFAULT_CHARACTER_SIZE);
  figure.addChild(body);
  container.addChild(figure, boundary, shield, alert);
  return Object.assign(container, {
    alert,
    shield,
    boundary,
    reset() {
      preview?.reset();
      alert.visible = true;
      alert.position.set(0, -22);
      alert.alpha = 1;
    },
    update(enemy: EnemyMarker, now: number, startedAt: number | undefined, reducedMotion: boolean) {
      if (currentName !== enemy.name) {
        currentName = enemy.name;
        figure.removeChild(body);
        body.destroy();
        preview = getSkin(currentName)?.create();
        body = preview?.sprite ?? new Graphics().circle(0, 0, MARKER_RADIUS).fill(0xc084fc);
        figure.addChild(body);
      }
      preview?.update(enemy.position, now, enemy.size);
      figure.scale.set(enemy.size / DEFAULT_CHARACTER_SIZE);
      updateBoundary(enemy.size);
      shield.scale.set(enemy.size / DEFAULT_CHARACTER_SIZE);
      shield.visible = enemy.shielded === true;
      const progress = startedAt === undefined ? 1 : Math.max(0, (now - startedAt) / TARGET_CUE_MS);
      alert.visible = progress < 1;
      if (alert.visible) {
        alert.position.set(0, -10 - enemy.size / 2 - (reducedMotion ? 0 : progress * 6));
        alert.alpha = reducedMotion ? 1 : Math.min(1, (1 - progress) * 4);
      }
    },
  });
}

function createPickupContent(
  mod: Pick<ArenaMod, "name">,
  hidden: boolean,
  potion: readonly [Texture, Texture] | null,
  sprites: ReadonlyMap<string, Texture | null>,
) {
  const { color, textColor, symbol, sprite } = getModAppearance(mod.name, hidden);
  const container = new Container();
  const texture = sprite ? sprites.get(sprite) : undefined;
  if (texture) {
    const size = hidden ? MYSTERY_BOX_SIZE : mod.name === "life" ? 15 : 18;
    container.addChild(new Sprite({ texture, anchor: 0.5, width: size, height: size }));
    return container;
  }
  if (potion) {
    const [glass, liquid] = potion;
    const size = { width: 15, height: 18 };
    container.addChild(
      new Sprite({ texture: liquid, anchor: 0.5, ...size, tint: color }),
      new Sprite({ texture: glass, anchor: 0.5, ...size }),
    );
    return container;
  }
  container.addChild(new Graphics().circle(0, 0, MARKER_RADIUS).fill(color));
  const label = new Text({
    text: symbol,
    style: {
      fill: textColor,
      fontFamily: "sans-serif",
      fontSize: 9,
      fontWeight: "bold",
    },
    resolution: 2,
    anchor: 0.5,
  });
  container.addChild(label);
  return container;
}

function createPickupMarker(
  mod: ArenaMod,
  potion: readonly [Texture, Texture] | null,
  sprites: ReadonlyMap<string, Texture | null>,
) {
  let name = mod.name;
  let hidden = !!mod.hidden;
  let revealed = false;
  const container = new Container();
  const shadow = new Graphics().ellipse(0, 0, 6, 1.8).fill({ color: 0x000000, alpha: 0.24 });
  const content = createPickupContent(mod, hidden, potion, sprites);
  container.addChild(shadow, content);
  return Object.assign(container, {
    update(next: ArenaMod, allSeeing: boolean) {
      const nextHidden = !!next.hidden && !allSeeing;
      const nextRevealed = !!next.hidden && allSeeing;
      if (next.name === name && nextHidden === hidden && nextRevealed === revealed) return;
      name = next.name;
      hidden = nextHidden;
      revealed = nextRevealed;
      while (content.children.length) {
        const child = content.children[0];
        content.removeChild(child);
        child.destroy({ children: true });
      }
      const nextContent = createPickupContent(next, hidden, potion, sprites);
      while (nextContent.children.length) {
        const child = nextContent.children[0];
        nextContent.removeChild(child);
        content.addChild(child);
      }
      nextContent.destroy();
      if (revealed) {
        const box = sprites.get(modSprites.hidden);
        content.addChild(
          box
            ? new Sprite({
                texture: box,
                anchor: 0.5,
                width: MYSTERY_BOX_SIZE,
                height: MYSTERY_BOX_SIZE,
                alpha: 0.2,
              })
            : new Graphics()
                .roundRect(
                  -MYSTERY_BOX_SIZE / 2,
                  -MYSTERY_BOX_SIZE / 2,
                  MYSTERY_BOX_SIZE,
                  MYSTERY_BOX_SIZE,
                  3,
                )
                .fill({ color: 0xb87333, alpha: 0.2 }),
        );
      }
    },
    animate(_now: number, _reducedMotion: boolean) {
      content.position.y = 0;
      shadow.alpha = 0.24;
    },
  });
}

function markerLayer<Marker extends PositionedMarker, View extends Container>(
  create: (marker: Marker) => View,
) {
  const container = new Container();
  const views = new Map<string, View>();
  const visible = new Set<string>();
  return {
    container,
    sync(markers: readonly Marker[], update?: (view: View, marker: Marker) => void) {
      visible.clear();
      for (const marker of markers) {
        visible.add(marker.id);
        let view = views.get(marker.id);
        if (!view) {
          view = create(marker);
          views.set(marker.id, view);
          container.addChild(view);
        }
        view.position.set(marker.position.x, marker.position.y);
        update?.(view, marker);
      }
      for (const [id, view] of views) {
        if (!visible.has(id)) {
          view.destroy({ children: true });
          views.delete(id);
        }
      }
    },
  };
}

/**
 * Syncs character markers with the viewer's visibility.
 *
 * @example
 * syncCharacters(players, playerMarkers, allSeeing, updatePlayer);
 */
function syncCharacters<
  Marker extends PositionedMarker & { visible: boolean; isLocal?: boolean },
  View extends Container,
>(
  layer: ReturnType<typeof markerLayer<Marker, View>>,
  markers: readonly Marker[],
  allSeeing: boolean,
  update: (view: View, marker: Marker) => void,
) {
  layer.sync(
    markers.filter((marker) => marker.visible || marker.isLocal || allSeeing),
    (view, marker) => {
      view.alpha = marker.visible ? 1 : 0.45;
      update(view, marker);
    },
  );
}

export async function createArenaRenderer() {
  const [renderer, [soldier, monsters, characters], potion, spriteEntries, arenaBackground] =
    await Promise.all([
      autoDetectRenderer({
        width: ARENA_WIDTH,
        height: ARENA_HEIGHT,
        resolution: 2,
        antialias: true,
        backgroundAlpha: 0,
        preference: ["webgl", "canvas"],
      }),
      Promise.all([
        loadPreview("Soldier"),
        Promise.all(
          (Object.keys(enemySkins) as (keyof typeof enemySkins)[]).map(
            async (name) => [name, await loadPreview(name)] as const,
          ),
        ),
        Promise.all(PLAYER_SKINS.map(async (name) => [name, await loadPreview(name)] as const)),
      ]),
      Promise.all([Assets.load<Texture>(potionBaseUrl), Assets.load<Texture>(potionTintUrl)]).catch(
        (error: unknown) => {
          console.warn("Could not load potion artwork; using pickup markers.", error);
          return null;
        },
      ),
      Promise.all(
        Object.values(modSprites).map(async (url) => {
          try {
            return [url, await Assets.load<Texture>(url)] as const;
          } catch (error: unknown) {
            console.warn(`Could not load pickup artwork ${url}; using a potion marker.`, error);
            return [url, null] as const;
          }
        }),
      ),
      Assets.load<Texture>(arenaBackgroundUrl).catch((error: unknown) => {
        console.warn("Could not load the arena background; using the plain background.", error);
        return null;
      }),
    ]);
  const pickupSprites = new Map<string, Texture | null>(spriteEntries);
  const skins = new Map<string, CharacterPreview>(monsters);
  const characterSkins = new Map<PlayerSkin, CharacterPreview>(characters);
  const getPlayerSkin = (skin: PlayerSkin | undefined) =>
    skin ? (characterSkins.get(skin) ?? null) : soldier;
  const unknownSkins = new Set<string>();
  const getSkin = (name: string) => {
    if (!skins.has(name) && !unknownSkins.has(name)) {
      console.warn(`No enemy skin is registered for "${name}".`);
      unknownSkins.add(name);
    }
    return skins.get(name) ?? null;
  };
  renderer.canvas.className = "block h-auto w-full";
  renderer.canvas.setAttribute("aria-label", ARENA_LABEL);
  const curseGlow = new FillGradient({
    type: "radial",
    center: { x: 0.5, y: 0.5 },
    innerRadius: 0,
    outerCenter: { x: 0.5, y: 0.5 },
    outerRadius: 0.5,
    colorStops: [
      { offset: 0, color: "rgba(255,204,92,0.82)" },
      { offset: 0.45, color: "rgba(255,180,51,0.56)" },
      { offset: 0.75, color: "rgba(250,156,37,0.2)" },
      { offset: 1, color: "rgba(250,156,37,0)" },
    ],
  });
  const stage = new Container({ eventMode: "none" });
  const background = new Container();
  if (arenaBackground) {
    background.addChild(
      new Sprite({ texture: arenaBackground, width: ARENA_WIDTH, height: ARENA_HEIGHT }),
    );
    renderer.texture.initSource(arenaBackground.source);
  }
  const walls = new Graphics();
  let drawnWallInset = 0;
  const updateWalls = (inset: number) => {
    if (drawnWallInset === inset) return;
    drawnWallInset = inset;
    walls.clear();
    if (inset <= 0) return;
    if (!walls.parent) background.addChild(walls);
    const x = ARENA_SIDE_WALL + inset;
    const y = ARENA_TILE_WALL + inset;
    const width = ARENA_WIDTH - 2 * x;
    const height = ARENA_HEIGHT - 2 * y;
    walls
      .rect(0, 0, ARENA_WIDTH, y)
      .rect(0, ARENA_HEIGHT - y, ARENA_WIDTH, y)
      .rect(0, y, x, height)
      .rect(ARENA_WIDTH - x, y, x, height)
      .fill({ color: 0x3f3f46 });
    walls.rect(x, y, width, height).stroke({ color: 0xa1a1aa, width: 3 });
  };
  const pickups = markerLayer((mod: ArenaMod) => createPickupMarker(mod, potion, pickupSprites));
  const players = markerLayer<PlayerMarker, ReturnType<typeof createPlayerMarker>>((player) =>
    createPlayerMarker(player, getPlayerSkin, curseGlow),
  );
  const enemies = markerLayer<EnemyMarker, ReturnType<typeof createEnemyMarker>>((enemy) =>
    createEnemyMarker(enemy.name, getSkin),
  );
  const collections = markerLayer((cue: CollectionCue) => {
    const container = new Container();
    const label = new Text({
      text: cue.name,
      style: NAMEPLATE_STYLE,
      resolution: 2,
      anchor: { x: 0.5, y: 0 },
    });
    label.position.set(0, 10);
    container.addChild(createPickupContent(cue, false, potion, pickupSprites), label);
    return Object.assign(container, { label });
  });
  const impacts = new Graphics();
  const localBoundary = new Graphics();
  let localBoundarySize = 0;
  const updateLocalBoundary = (size: number) => {
    if (localBoundarySize === size) return;
    localBoundarySize = size;
    const { radius } = characterBounds(size, PLAYER_RADIUS, 9);
    localBoundary.clear().circle(0, 0, radius).stroke({ color: 0x09090b, width: 2.5, alpha: 0.9 });
    localBoundary.circle(0, 0, radius).stroke({ color: 0xffffff, width: 1.1 });
  };
  updateLocalBoundary(DEFAULT_CHARACTER_SIZE);
  const curseBoundary = new Graphics();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  stage.addChild(
    background,
    pickups.container,
    players.container,
    enemies.container,
    collections.container,
    impacts,
    localBoundary,
    curseBoundary,
  );

  const pickupPreviews = [
    ...new Set(
      [mineField, speedDemon, minions, DEFAULT_GAME_CONFIG, ...tutorialLevels].map(
        ({ mods }) => mods,
      ),
    ),
  ].flatMap((mods) => {
    const visible = createArenaMods(mods, () => 1 - Number.EPSILON, true);
    const hidden = createArenaMods(mods, () => 0, true).filter(
      (mod, index) => mod.hidden !== visible[index].hidden,
    );
    return visible.concat(hidden);
  });
  const pickupLayout = pickupPreviews.map((mod, index) =>
    Object.assign(mod, { id: `preview-${index}` }),
  );
  const enemyLayout = monsters.map(([name], index) => ({
    id: `enemy-${index + 1}`,
    name,
    visible: true,
    size: DEFAULT_CHARACTER_SIZE,
    position: { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2 },
  }));
  for (const preview of [
    soldier,
    ...monsters.map(([, skin]) => skin),
    ...characters.map(([, skin]) => skin),
  ]) {
    for (const sheet of preview?.sheets ?? []) renderer.texture.initSource(sheet.source);
  }
  for (const texture of potion ?? []) renderer.texture.initSource(texture.source);
  for (const texture of pickupSprites.values()) {
    if (texture) renderer.texture.initSource(texture.source);
  }
  let preparedRoster: string | null = null;

  return {
    canvas: renderer.canvas,
    prepareRoster(roster: readonly Pick<PlayerMarker, "id" | "name">[]) {
      const signature = JSON.stringify(roster.map(({ id, name }) => [id, name]));
      if (signature === preparedRoster) return;
      // These offscreen positions just exercise the render paths; the first snapshot supplies the real layout.
      pickups.sync(pickupLayout, (view, mod) => view.update(mod, false));
      enemies.sync(enemyLayout, (view) => view.reset());
      const playerLayout = roster.map((player, index) => ({
        ...player,
        skin: PLAYER_SKINS[index % PLAYER_SKINS.length],
        position: { x: ((index + 1) * ARENA_WIDTH) / (roster.length + 1), y: ARENA_HEIGHT / 3 },
        isLocal: false,
        isCursed: false,
        shielded: false,
        visible: true,
        size: DEFAULT_CHARACTER_SIZE,
        velocity: PLAYER_SPEED + 50,
        respawnVersion: 0,
      }));
      players.sync(playerLayout, (view, player) => {
        view.setSkin(player.skin);
        const scale = player.size / DEFAULT_CHARACTER_SIZE;
        view.character.scale.set(scale);
        view.curse.container.scale.set(scale);
        view.shield.scale.set(scale);
        view.label.text = player.name;
        view.label.position.set(0, PLAYER_LABEL_OFFSET);
        view.label.anchor.y = 0;
        view.curse.container.visible = true;
        view.shield.visible = true;
        view.preview?.reset();
        view.resetTrail();
        view.updateTrail(
          { ...player, position: { x: player.position.x - 8, y: player.position.y } },
          0,
          false,
        );
        view.updateTrail(player, 33, false);
      });
      updateWalls(0);
      curseBoundary.clear();
      impacts.clear();
      impacts.visible = false;
      renderer.render(stage);
      renderer.clear();
      localBoundary.visible = false;
      players.sync(playerLayout, (view) => view.resetTrail());
      preparedRoster = signature;
    },
    draw(
      now: number,
      visiblePlayers: readonly PlayerMarker[],
      visibleEnemies: readonly EnemyMarker[],
      arenaMods: readonly ArenaMod[],
      cues: readonly { impacts: readonly EnemyImpact[] }[],
      allSeeing = false,
      cursedThreatDistance = Infinity,
      targetCues?: ReadonlyMap<string, number>,
      collectionCues: readonly CollectionCue[] = [],
      wallInset = 0,
    ) {
      preparedRoster = null;
      updateWalls(wallInset);
      pickups.sync(arenaMods, (view, mod) => {
        view.update(mod, allSeeing);
        view.animate(now, reducedMotion.matches);
      });
      const localPlayer = visiblePlayers.find((player) => player.isLocal);
      localBoundary.visible = !!localPlayer;
      if (localPlayer) {
        updateLocalBoundary(localPlayer.size);
        localBoundary.position.set(localPlayer.position.x, localPlayer.position.y);
        localBoundary.alpha = localPlayer.visible ? 1 : 0.45;
      }
      curseBoundary.clear();
      if (localPlayer?.isCursed) {
        const threat = Math.max(0, Math.min(1, 1 - cursedThreatDistance / CURSE_THREAT_DISTANCE));
        const phase = (now / 1000) * 0.9 * Math.PI * 2;
        const beat = reducedMotion.matches ? 0 : (Math.sin(phase) + 1) / 2;
        const inset = wallInset + 8 + threat * 13 + beat * (reducedMotion.matches ? 0 : 2);
        const glowAlpha = 0.16 + threat * 0.2 + beat * 0.12;
        curseBoundary
          .roundRect(
            inset - 3,
            inset - 3,
            ARENA_WIDTH - 2 * (inset - 3),
            ARENA_HEIGHT - 2 * (inset - 3),
            12,
          )
          .stroke({ color: 0xff2b1c, width: 14, alpha: glowAlpha * 0.45 });
        curseBoundary
          .roundRect(inset, inset, ARENA_WIDTH - 2 * inset, ARENA_HEIGHT - 2 * inset, 10)
          .stroke({ color: 0xff351f, width: 6, alpha: glowAlpha });
        curseBoundary
          .roundRect(
            inset + 2,
            inset + 2,
            ARENA_WIDTH - 2 * (inset + 2),
            ARENA_HEIGHT - 2 * (inset + 2),
            8,
          )
          .stroke({ color: 0xffb05a, width: 1.5, alpha: 0.65 + beat * 0.3 });
      }
      syncCharacters(players, visiblePlayers, allSeeing, (view, player) => {
        view.setSkin(player.skin);
        const scale = player.size / DEFAULT_CHARACTER_SIZE;
        view.character.scale.set(scale);
        view.curse.container.scale.set(scale);
        view.shield.scale.set(scale);
        view.body.tint = player.isLocal ? 0xf87171 : 0x7dd3fc;
        const { label } = view;
        if (label.text !== player.name) label.text = player.name;
        label.style.fill = player.isLocal ? 0x4ade80 : 0xffffff;
        const { x, y } = player.position;
        const halfWidth = label.width / 2;
        const labelOffset = (view.preview ? PLAYER_LABEL_OFFSET : MARKER_RADIUS + 2) * scale;
        const labelAbove = y + labelOffset + label.height > ARENA_HEIGHT;
        label.anchor.y = labelAbove ? 1 : 0;
        label.position.set(
          Math.max(halfWidth, Math.min(ARENA_WIDTH - halfWidth, x)) - x,
          labelAbove ? -labelOffset : labelOffset,
        );
        view.shield.visible = player.shielded;
        view.curse.container.visible = player.isCursed;
        if (player.isCursed) view.curse.update(now, reducedMotion.matches);
        view.preview?.update(player.position, now);
        view.updateTrail(player, now, reducedMotion.matches);
      });
      syncCharacters(enemies, visibleEnemies, allSeeing, (view, enemy) =>
        view.update(enemy, now, targetCues?.get(enemy.id), reducedMotion.matches),
      );
      collections.sync(
        collectionCues.filter((cue) => now < cue.expiresAt),
        (view, cue) => {
          const progress = Math.max(0, (now - cue.startedAt) / (cue.expiresAt - cue.startedAt));
          const halfWidth = view.label.width / 2;
          view.label.position.set(
            Math.max(halfWidth, Math.min(ARENA_WIDTH - halfWidth, cue.position.x)) - cue.position.x,
            10,
          );
          view.position.set(cue.position.x, cue.position.y);
          view.alpha = reducedMotion.matches ? 1 : 1 - progress;
        },
      );

      if (cues.length || impacts.visible) {
        impacts.clear();
        impacts.visible = cues.length > 0;
        for (const cue of cues) {
          for (const { playerPosition, enemyPosition } of cue.impacts) {
            const x = (playerPosition.x + enemyPosition.x) / 2;
            const y = (playerPosition.y + enemyPosition.y) / 2;
            impacts.circle(x, y, IMPACT_RADIUS).stroke({ color: 0xfef08a, width: 2 });
          }
        }
      }
      renderer.render(stage);
    },
    destroy() {
      stage.destroy({ children: true });
      curseGlow.destroy();
      soldier?.destroy();
      for (const [, monster] of monsters) monster?.destroy();
      for (const [, character] of characters) character?.destroy();
      renderer.destroy({ removeView: true });
    },
  };
}
