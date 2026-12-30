import {
  MAX_WALL_INSET,
  safeSpawn,
  trySafeSpawn,
  type Position,
  type SpawnObstacle,
} from "./arena";
import {
  addCharacterMod,
  characterBounds,
  clearCharacterMods,
  DEFAULT_CHARACTER_SIZE,
  isShielded,
  isStatLocked,
  MAX_CHARACTER_SIZE,
} from "./character";
import { advanceCurse, CURSE_IMMUNITY_SECONDS, type CurseState } from "./curse";
import { advanceEnemies, ENEMY_RADIUS, type Enemy, type EnemyImpact } from "./enemy";
import { every, type Every } from "./util/every";
import { ish, sampleIsh, type Ish } from "./util/ish";
import { SIZE } from "./levelStats";
import { advanceMagneticPickup } from "./magnetism";
import type { Character } from "./character";
import {
  createArenaMods,
  prepareModDefinitions,
  spawnArenaMod,
  touchesMod,
  isImmediateMod,
  type ArenaMod,
  type ModChoice,
  type ModDefinitions,
  type Mod,
  type PickupCollection,
} from "./mod";
import {
  advancePlayer,
  clampPlayerPosition,
  MAX_STAMINA,
  PLAYER_ACCELERATION,
  PLAYER_DEFAULT_HEALTH,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  type MovementInput,
  type Player,
} from "./player";
import { choiceOptions, resolveChoice, sample, type Choice } from "./util/sample";
import { randomMod } from "./mods";

export interface GameState {
  levelName?: string;
  levelBriefing?: string;
  duration?: number;
  squeeze?: GameConfig["squeeze"];
  // How far each wall has closed in from its starting position.
  wallInset?: number;
  // Seconds each player has held the curse; only tracked on Capture the Flag levels.
  flagHeld?: ReadonlyMap<string, number>;
  activePlayers: ReadonlyMap<string, Player>;
  health: ReadonlyMap<string, number>;
  enemies: readonly Enemy[];
  arenaMods: readonly ArenaMod[];
  pickupVelocities: ReadonlyMap<string, Position>;
  enemySchedules: readonly EnemySchedule[];
  nextEnemyId: number;
  modSchedules: readonly ModSchedule[];
  nextModId: number;
  curse: CurseState;
  multiplayer: boolean;
  competitive?: boolean;
  // Players eliminated by the latest tick that eliminated anyone.
  lastEliminated?: readonly string[];
}

export type GameEvent =
  | {
      type: "enemy_spawned";
      id: string;
    }
  | {
      type: "enemy_spawn_blocked";
      schedule: number;
    }
  | {
      type: "pickup_collected";
      collector: "player" | "enemy";
      id: string;
      pickup: string;
    }
  | {
      type: "player_cursed" | "player_eliminated" | "player_respawned";
      id: string;
    };

type GamePlayer = {
  id: string;
  health: number;
  velocity: number;
  acceleration?: number;
  size?: number;
  growth?: number;
};

type EnemyDefinition = {
  name?: string;
  velocity: number | Ish;
  acceleration?: number | Ish;
  size?: number | Ish;
  growth?: number;
  shielded?: boolean;
};
type EnemyChoice = Choice<EnemyDefinition>;
type EnemySchedule = {
  readonly definition: EnemyChoice;
  readonly interval: number | Ish;
  readonly remaining: number;
};
type ModSchedule = {
  readonly definition: ModChoice;
  readonly interval: number | Ish;
  readonly remaining: number;
};

export interface GameConfig {
  // Shown in the arena title; unnamed levels are numbered instead.
  name?: string;
  // Read during the pause before the level, so keep it to one short line.
  briefing?: string;
  duration?: number;
  enemies: Iterable<EnemyChoice | Every<EnemyChoice>>;
  mods: ModDefinitions;
  // Walls close in at `speed` arena units per second until each has moved `limit` units.
  squeeze?: { speed: number; limit: number };
  // The survivor who held the curse longest when time runs out wins.
  captureTheFlag?: boolean;
  // Multiplayer rounds end as soon as only one player is left.
  competitive?: boolean;
}

const DEFAULT_ENEMY_SPEED = 75;

/**
 * Describes a random large monster with the given movement stats.
 *
 * @example
 * const enemies = [every(ish(12), roamingEnemies(ish(75), 2))];
 */
export function roamingEnemies(velocity: number | Ish, acceleration: number | Ish) {
  return sample(
    [
      "golem-1",
      "golem-2",
      "golem-3",
      "skeleton-1",
      "skeleton-2",
      "skeleton-3",
      "orc",
      "ogre",
      "goblin",
    ].map((name) => ({ name, size: ish(SIZE.large), velocity, acceleration })),
  );
}

const defaultEnemies = roamingEnemies(ish(DEFAULT_ENEMY_SPEED), ish(2));

export const DEFAULT_GAME_CONFIG: GameConfig = {
  enemies: [every(ish(12), defaultEnemies)],
  mods: [every(ish(4), randomMod)],
};

const NO_MOVEMENT: MovementInput = { x: 0, y: 0 };
const NO_EVENTS: readonly GameEvent[] = [];
const NO_IMPACTS: readonly EnemyImpact[] = [];
const NO_COLLECTIONS: readonly PickupCollection[] = [];

function validateEnemy({
  name = "enemy",
  velocity: velocityConfig,
  acceleration: accelerationConfig = 10,
  size: sizeConfig = DEFAULT_CHARACTER_SIZE,
  growth = 0,
  shielded,
}: EnemyDefinition) {
  const minVelocity =
    typeof velocityConfig === "number"
      ? velocityConfig
      : ish(velocityConfig.value, velocityConfig.spread).value - velocityConfig.spread;
  const minAcceleration =
    typeof accelerationConfig === "number"
      ? accelerationConfig
      : ish(accelerationConfig.value, accelerationConfig.spread).value - accelerationConfig.spread;
  const sizeRange =
    typeof sizeConfig === "number"
      ? { value: sizeConfig, spread: 0 }
      : ish(sizeConfig.value, sizeConfig.spread);
  if (
    !name.trim() ||
    !Number.isFinite(minVelocity) ||
    minVelocity < 0 ||
    !Number.isFinite(minAcceleration) ||
    minAcceleration < 0 ||
    !Number.isFinite(sizeRange.value) ||
    sizeRange.value - sizeRange.spread <= 0 ||
    sizeRange.value + sizeRange.spread > MAX_CHARACTER_SIZE ||
    !Number.isFinite(growth) ||
    growth < 0 ||
    (shielded !== undefined && typeof shielded !== "boolean")
  ) {
    throw new Error("Invalid enemy configuration.");
  }
}

function validateEnemyChoice(choice: EnemyChoice) {
  for (const definition of choiceOptions(choice)) validateEnemy(definition);
}

function spawnEnemy(
  definition: EnemyDefinition,
  id: string,
  position: Position,
  size: number,
  random: () => number,
): Enemy {
  const {
    name = "enemy",
    velocity: velocityConfig,
    acceleration: accelerationConfig = 10,
    growth,
    shielded,
  } = definition;
  const velocity = sampleIsh(velocityConfig, random);
  const acceleration = sampleIsh(accelerationConfig, random);
  return {
    id,
    name: name.trim(),
    size,
    velocity,
    acceleration,
    magnetism: 0,
    visible: true,
    position,
    mods: [],
    ...(growth === undefined ? {} : { growth }),
    ...(shielded === undefined ? {} : { shielded }),
  };
}

function initialEnemies(
  definitions: GameConfig["enemies"],
  occupied: SpawnObstacle[],
  random: () => number,
): { enemies: Enemy[]; enemySchedules: EnemySchedule[]; nextEnemyId: number } {
  const enemies: Enemy[] = [];
  const enemySchedules: EnemySchedule[] = [];
  for (const entry of definitions) {
    if ("kind" in entry && entry.kind === "every") {
      const { interval, value } = every(entry.interval, entry.value);
      validateEnemyChoice(value);
      enemySchedules.push({
        definition: value,
        interval,
        remaining: sampleIsh(interval, random),
      });
    } else {
      validateEnemyChoice(entry);
      const definition = resolveChoice(entry, random);
      const size = sampleIsh(definition.size ?? DEFAULT_CHARACTER_SIZE, random);
      const bounds = characterBounds(size, ENEMY_RADIUS, 12);
      const position = safeSpawn(bounds.radius, occupied, random, bounds);
      occupied.push({ position, radius: bounds.radius });
      enemies.push(spawnEnemy(definition, `enemy-${enemies.length + 1}`, position, size, random));
    }
  }
  return { enemies, enemySchedules, nextEnemyId: enemies.length + 1 };
}

function randomPlayerId(ids: readonly string[], random: () => number): string | null {
  return ids.length ? ids[Math.floor(random() * ids.length)] : null;
}

function initialMods(definitions: ModDefinitions, random: () => number) {
  const { immediate, scheduled } = prepareModDefinitions(definitions);
  const arenaMods = createArenaMods(immediate, random);
  const modSchedules = scheduled.map(({ interval, value }) => ({
    definition: value,
    interval,
    remaining: sampleIsh(interval, random),
  }));
  return { arenaMods, modSchedules, nextModId: arenaMods.length + 1 };
}

export function createGame(
  players: readonly GamePlayer[],
  random: () => number,
  config: GameConfig = DEFAULT_GAME_CONFIG,
): GameState {
  if (players.length === 0) throw new Error("Cannot start a game without players.");
  validateDuration(config.duration);
  validateSqueeze(config.squeeze);
  const cursedPlayerId = randomPlayerId(
    players.map((player) => player.id),
    random,
  );
  const activePlayers = new Map<string, Player>();
  const health = new Map<string, number>();
  const occupied: SpawnObstacle[] = [];
  for (const player of players) {
    if (
      player.acceleration !== undefined &&
      (!Number.isFinite(player.acceleration) || player.acceleration < 0)
    ) {
      throw new Error(`Invalid player acceleration for ${player.id}.`);
    }
    const size = player.size ?? DEFAULT_CHARACTER_SIZE;
    if (!Number.isFinite(size) || size <= 0 || size > MAX_CHARACTER_SIZE)
      throw new Error(`Invalid player size for ${player.id}.`);
    if (player.growth !== undefined && (!Number.isFinite(player.growth) || player.growth < 0))
      throw new Error(`Invalid player growth for ${player.id}.`);
    const bounds = characterBounds(size, PLAYER_RADIUS, 9);
    health.set(player.id, player.health);
    const position = safeSpawn(bounds.radius, occupied, random, bounds);
    occupied.push({ position, radius: bounds.radius });
    activePlayers.set(player.id, {
      position,
      size,
      ...(player.growth === undefined ? {} : { growth: player.growth }),
      velocity: player.velocity,
      acceleration: player.acceleration ?? PLAYER_ACCELERATION,
      magnetism: 0,
      visible: true,
      mods: [],
      respawnVersion: 0,
      stamina: MAX_STAMINA,
      exhaustion: 0,
    });
  }
  return {
    levelName: config.name,
    levelBriefing: config.briefing,
    duration: config.duration,
    squeeze: config.squeeze,
    competitive: config.competitive,
    ...(config.captureTheFlag && { flagHeld: new Map<string, number>() }),
    activePlayers,
    health,
    ...initialEnemies(config.enemies, occupied, random),
    ...initialMods(config.mods, random),
    pickupVelocities: new Map(),
    curse: { cursedPlayerId, immunity: new Map() },
    multiplayer: players.length > 1,
  };
}

export function restoreGame(
  players: readonly (GamePlayer & {
    position: Position | null;
    isCursed: boolean;
  })[],
  multiplayer: boolean,
  random: () => number,
  config: GameConfig = DEFAULT_GAME_CONFIG,
): GameState {
  validateDuration(config.duration);
  validateSqueeze(config.squeeze);
  const activePlayers = new Map<string, Player>();
  const health = new Map<string, number>();
  for (const player of players) {
    if (
      player.acceleration !== undefined &&
      (!Number.isFinite(player.acceleration) || player.acceleration < 0)
    ) {
      throw new Error(`Invalid player acceleration for ${player.id}.`);
    }
    const size = player.size ?? DEFAULT_CHARACTER_SIZE;
    if (!Number.isFinite(size) || size <= 0 || size > MAX_CHARACTER_SIZE)
      throw new Error(`Invalid player size for ${player.id}.`);
    if (player.growth !== undefined && (!Number.isFinite(player.growth) || player.growth < 0))
      throw new Error(`Invalid player growth for ${player.id}.`);
    health.set(player.id, player.health);
    if (player.health > 0 && player.position) {
      activePlayers.set(player.id, {
        position: clampPlayerPosition(player.position, size),
        size,
        ...(player.growth === undefined ? {} : { growth: player.growth }),
        velocity: player.velocity,
        acceleration: player.acceleration ?? PLAYER_ACCELERATION,
        magnetism: 0,
        visible: true,
        mods: [],
        respawnVersion: 0,
        stamina: MAX_STAMINA,
        exhaustion: 0,
      });
    }
  }
  const survivors = players.filter((player) => player.health > 0);
  const occupied = Array.from(activePlayers.values(), ({ position, size }) => ({
    position,
    radius: characterBounds(size, PLAYER_RADIUS, 9).radius,
  }));
  return {
    levelName: config.name,
    levelBriefing: config.briefing,
    duration: config.duration,
    squeeze: config.squeeze,
    competitive: config.competitive,
    ...(config.captureTheFlag && { flagHeld: new Map<string, number>() }),
    activePlayers,
    health,
    ...initialEnemies(config.enemies, occupied, random),
    ...initialMods(config.mods, random),
    pickupVelocities: new Map(),
    curse: {
      cursedPlayerId:
        survivors.find((player) => player.isCursed)?.id ??
        randomPlayerId(
          survivors.map((player) => player.id),
          random,
        ),
      immunity: new Map(),
    },
    multiplayer,
  };
}

function validateSqueeze(squeeze: GameConfig["squeeze"]) {
  if (
    squeeze &&
    (!Number.isFinite(squeeze.speed) ||
      squeeze.speed <= 0 ||
      !(squeeze.limit > 0 && squeeze.limit <= MAX_WALL_INSET))
  )
    throw new Error("Invalid level squeeze.");
}

function validateDuration(duration: number | undefined) {
  if (
    duration !== undefined &&
    (!Number.isFinite(duration) || duration <= 0 || duration > Number.MAX_SAFE_INTEGER / 1000)
  )
    throw new Error("Invalid level duration.");
}

export function gameOutcome(
  state: GameState,
  elapsedSeconds = 0,
): { winnerId: string | null } | null {
  const lastStanding = state.competitive && state.multiplayer && state.activePlayers.size === 1;
  if (
    lastStanding ||
    state.activePlayers.size === 0 ||
    (state.duration !== undefined && elapsedSeconds >= state.duration)
  )
    return { winnerId: longestFlagHolder(state) };
  return null;
}

/**
 * Returns who earns a crown for a finished round: the survivors, or the last players
 * eliminated if nobody survived. Capture the Flag narrows them to the longest holders.
 *
 * @example
 * if (gameOutcome(state, elapsed)) roundWinners(state); // ["player-id"]
 */
export function roundWinners({ activePlayers, flagHeld, lastEliminated }: GameState): string[] {
  const contenders = activePlayers.size ? [...activePlayers.keys()] : [...(lastEliminated ?? [])];
  if (!flagHeld) return contenders;
  const longest = Math.max(...contenders.map((id) => flagHeld.get(id) ?? 0));
  return contenders.filter((id) => (flagHeld.get(id) ?? 0) > longest - 1e-9);
}

// Only survivors are eligible, and an exact tie has no winner.
function longestFlagHolder({ flagHeld, activePlayers }: GameState): string | null {
  if (!flagHeld) return null;
  let winnerId: string | null = null;
  let longest = 0;
  for (const id of activePlayers.keys()) {
    const held = flagHeld.get(id) ?? 0;
    if (held > longest + 1e-9) {
      winnerId = id;
      longest = held;
    } else if (held > longest - 1e-9) winnerId = null;
  }
  return winnerId;
}

function holdFlag(flagHeld: ReadonlyMap<string, number>, holderId: string | null, dt: number) {
  if (holderId === null) return flagHeld;
  return new Map(flagHeld).set(holderId, (flagHeld.get(holderId) ?? 0) + dt);
}

export function removeGamePlayer(
  state: GameState,
  id: string,
  reason: "forfeit" | "disconnect",
  random: () => number,
): GameState {
  const activePlayers = new Map(state.activePlayers);
  activePlayers.delete(id);
  const health = new Map(state.health);
  if (reason === "forfeit") health.set(id, 0);
  else health.delete(id);
  const nextState = { ...state, activePlayers, health };
  if (gameOutcome(nextState)) {
    return { ...nextState, curse: { cursedPlayerId: null, immunity: new Map() } };
  }
  const immunity = new Map(state.curse.immunity);
  immunity.delete(id);
  const cursedPlayerId =
    state.curse.cursedPlayerId === id
      ? randomPlayerId([...activePlayers.keys()], random)
      : state.curse.cursedPlayerId;
  return {
    ...nextState,
    curse: { cursedPlayerId, immunity },
  };
}

type AdvanceContext = {
  state: GameState;
  inputs: ReadonlyMap<string, MovementInput>;
  dt: number;
  wallInset: number;
  random: () => number;
  activePlayers: Map<string, Player>;
  health: Map<string, number>;
  enemies: readonly Enemy[];
  arenaMods: ArenaMod[] | undefined;
  pickupVelocities: ReadonlyMap<string, Position>;
  enemySchedules: readonly EnemySchedule[];
  nextEnemyId: number;
  modSchedules: readonly ModSchedule[];
  nextModId: number;
  curse: CurseState;
  changed: boolean;
  cursedEliminated: boolean;
  cursedRespawned: boolean;
  events: GameEvent[] | undefined;
  impacts: EnemyImpact[] | undefined;
  collections: PickupCollection[] | undefined;
};

function validateElapsedTime(state: GameState, dt: number) {
  if (
    (state.squeeze || state.enemySchedules.length > 0 || state.modSchedules.length > 0) &&
    (!Number.isFinite(dt) || dt < 0)
  ) {
    throw new Error("Invalid elapsed time for spawn schedules.");
  }
}

function advancePlayers(context: AdvanceContext) {
  const { state, inputs, dt, activePlayers, health } = context;
  for (const [id, player] of activePlayers) {
    const input = inputs.get(id);
    const remaining = health.get(id);
    if (remaining === undefined || remaining <= 0) {
      throw new Error(`Missing active health for ${id}`);
    }
    let character = advancePlayer(
      { ...player, health: remaining },
      input ?? NO_MOVEMENT,
      dt,
      context.wallInset,
    );
    if (character.health > 0 && character.health < remaining) {
      character = clearCharacterMods({ ...character, ensnared: undefined });
    }
    const { health: updatedHealth, ...updatedPlayer } = character;
    if (updatedHealth <= 0) {
      health.set(id, 0);
      activePlayers.delete(id);
      (context.events ??= []).push({ type: "player_eliminated", id });
      if (id === state.curse.cursedPlayerId) context.cursedEliminated = true;
      context.changed = true;
      continue;
    }
    health.set(id, updatedHealth);
    const next = character.position;
    if (next.x !== player.position.x || next.y !== player.position.y) {
      context.changed = true;
    }
    if (
      character.mods.length !== player.mods.length ||
      character.velocity !== player.velocity ||
      character.size !== player.size
    )
      context.changed = true;
    if (character.stamina !== player.stamina || character.exhaustion !== player.exhaustion)
      context.changed = true;
    if (character.ensnared !== player.ensnared) context.changed = true;
    activePlayers.set(id, updatedPlayer);
  }
}

function advanceEnemyMovement(context: AdvanceContext) {
  const { state, activePlayers, dt } = context;
  const enemyResult = advanceEnemies(
    state.enemies,
    [...activePlayers].map(([id, player]) => ({
      id,
      position: player.position,
      visible: player.visible,
      size: player.size,
    })),
    state.curse.cursedPlayerId,
    dt,
    context.wallInset,
  );
  if (
    enemyResult.enemies.some(
      (enemy, index) =>
        enemy.position.x !== state.enemies[index].position.x ||
        enemy.position.y !== state.enemies[index].position.y ||
        enemy.velocity !== state.enemies[index].velocity ||
        enemy.size !== state.enemies[index].size ||
        enemy.mods.length !== state.enemies[index].mods.length,
    )
  )
    context.changed = true;
  context.enemies = enemyResult.enemies;
  return enemyResult.hits;
}

function processEnemyHits(
  context: AdvanceContext,
  hits: readonly {
    id: string;
    enemyPosition: Position;
  }[],
) {
  const { state, activePlayers, health, random } = context;
  for (const { id, enemyPosition } of hits) {
    const remaining = health.get(id);
    if (remaining === undefined || remaining <= 0) {
      throw new Error(`Missing active health for ${id}`);
    }
    const player = activePlayers.get(id);
    if (!player) throw new Error(`Missing active player ${id}`);
    if (isShielded(player) || isStatLocked(player, "health")) continue;
    (context.impacts ??= []).push({
      playerPosition: player.position,
      enemyPosition,
    });
    const afterHit = remaining - 1;
    const cleared =
      afterHit > 0
        ? clearCharacterMods({ ...player, health: afterHit, ensnared: undefined })
        : null;
    const remainingHealth = cleared?.health ?? afterHit;
    health.set(id, Math.max(0, remainingHealth));
    if (remainingHealth <= 0) {
      activePlayers.delete(id);
      (context.events ??= []).push({ type: "player_eliminated", id });
      if (id === state.curse.cursedPlayerId) context.cursedEliminated = true;
    } else {
      if (!cleared) throw new Error(`Missing surviving player ${id}`);
      const { health: _health, ...survivor } = cleared;
      const occupied = context.enemies.map(({ position, size }) => ({
        position,
        radius: characterBounds(size, ENEMY_RADIUS, 12).radius,
      }));
      for (const [otherId, other] of activePlayers) {
        if (otherId !== id)
          occupied.push({
            position: other.position,
            radius: characterBounds(other.size, PLAYER_RADIUS, 9).radius,
          });
      }
      const bounds = characterBounds(survivor.size, PLAYER_RADIUS, 9, context.wallInset);
      activePlayers.set(id, {
        ...survivor,
        // Closing walls can leave no clear space, so fall back to any spot inside them.
        position:
          trySafeSpawn(bounds.radius, occupied, random, bounds) ??
          safeSpawn(bounds.radius, [], random, bounds),
        respawnVersion: player.respawnVersion + 1,
      });
      if (id === state.curse.cursedPlayerId) context.cursedRespawned = true;
      (context.events ??= []).push({ type: "player_respawned", id });
    }
    context.changed = true;
  }
}

function findModCollector(
  context: AdvanceContext,
  mod: ArenaMod,
): { collector: [string, Player] | undefined; enemyIndex: number } {
  let collector: [string, Player] | undefined;
  for (const entry of context.activePlayers) {
    if (
      touchesMod(entry[1].position, characterBounds(entry[1].size, PLAYER_RADIUS, 9).radius, mod)
    ) {
      collector = entry;
      break;
    }
  }
  const enemyIndex = collector
    ? -1
    : context.enemies.findIndex((enemy) =>
        touchesMod(enemy.position, characterBounds(enemy.size, ENEMY_RADIUS, 12).radius, mod),
      );
  return { collector, enemyIndex };
}

// Passes the collector's curse to a random unshielded player, if there is one.
function cleanseCurse(context: AdvanceContext, id: string) {
  if (context.curse.cursedPlayerId !== id) return;
  const others = [...context.activePlayers].flatMap(([otherId, other]) =>
    otherId !== id && !isShielded(other) ? [otherId] : [],
  );
  if (others.length === 0) return;
  const cursedPlayerId = randomPlayerId(others, context.random)!;
  const immunity = new Map(context.curse.immunity);
  immunity.delete(cursedPlayerId);
  immunity.set(id, CURSE_IMMUNITY_SECONDS);
  context.curse = { cursedPlayerId, immunity };
  // The curse has already left anyone who respawned this tick.
  context.cursedRespawned = false;
}

function collectPlayerMod(
  context: AdvanceContext,
  id: string,
  player: Player,
  mod: ArenaMod,
  effect: Mod,
) {
  (context.events ??= []).push({
    type: "pickup_collected",
    collector: "player",
    id,
    pickup: mod.name,
  });
  const remaining = context.health.get(id);
  if (remaining === undefined || remaining <= 0) {
    throw new Error(`Missing active health for ${id}`);
  }
  if (effect.blockedByShield && isShielded(player)) return;
  if (effect.cleanse) {
    cleanseCurse(context, id);
    return;
  }
  if (mod.name === "revive") {
    const eliminated = [...context.health].flatMap(([playerId, health]) =>
      health <= 0 && !context.activePlayers.has(playerId) ? [playerId] : [],
    );
    if (eliminated.length > 0) {
      const revivedId = eliminated[Math.floor(context.random() * eliminated.length)]!;
      const occupied = context.enemies.map(({ position, size }) => ({
        position,
        radius: characterBounds(size, ENEMY_RADIUS, 12).radius,
      }));
      for (const other of context.activePlayers.values()) {
        occupied.push({
          position: other.position,
          radius: characterBounds(other.size, PLAYER_RADIUS, 9).radius,
        });
      }
      const bounds = characterBounds(DEFAULT_CHARACTER_SIZE, PLAYER_RADIUS, 9, context.wallInset);
      const position =
        trySafeSpawn(bounds.radius, occupied, context.random, bounds) ??
        safeSpawn(bounds.radius, [], context.random, bounds);
      context.health.set(revivedId, PLAYER_DEFAULT_HEALTH);
      context.activePlayers.set(revivedId, {
        position,
        size: DEFAULT_CHARACTER_SIZE,
        velocity: PLAYER_SPEED,
        acceleration: PLAYER_ACCELERATION,
        magnetism: 0,
        visible: true,
        mods: [],
        respawnVersion: player.respawnVersion + 1,
        stamina: MAX_STAMINA,
        exhaustion: 0,
      });
      context.events.push({ type: "player_respawned", id: revivedId });
    }
    context.changed = true;
    return;
  }
  let character =
    mod.name === "snare"
      ? { ...player, health: remaining, ensnared: mod.id }
      : addCharacterMod({ ...player, health: remaining }, effect);
  if (character.health > 0 && character.health < remaining) {
    character = clearCharacterMods({ ...character, ensnared: undefined });
  }
  const { health: updatedHealth, ...updatedPlayer } = character;
  if (updatedHealth <= 0) {
    context.health.set(id, 0);
    context.activePlayers.delete(id);
    context.events.push({ type: "player_eliminated", id });
    if (id === context.curse.cursedPlayerId) context.cursedEliminated = true;
  } else {
    context.health.set(id, updatedHealth);
    context.activePlayers.set(id, updatedPlayer);
  }
}

function collectEnemyMod(context: AdvanceContext, enemyIndex: number, mod: ArenaMod, effect: Mod) {
  (context.events ??= []).push({
    type: "pickup_collected",
    collector: "enemy",
    id: context.enemies[enemyIndex].id,
    pickup: mod.name,
  });
  context.enemies = context.enemies.map((enemy, index) =>
    index === enemyIndex &&
    !isImmediateMod(effect) &&
    !(effect.blockedByShield && isShielded(enemy))
      ? addCharacterMod(enemy, effect)
      : enemy,
  );
}

function collectArenaMods(context: AdvanceContext) {
  const mods = context.arenaMods ?? context.state.arenaMods;
  let retained: ArenaMod[] | undefined;
  for (let index = 0; index < mods.length; index++) {
    const mod = mods[index];
    const { collector, enemyIndex } = findModCollector(context, mod);
    if (!collector && enemyIndex === -1) {
      retained?.push(mod);
      continue;
    }
    retained ??= mods.slice(0, index);
    (context.collections ??= []).push({ id: mod.id, name: mod.name, position: mod.position });
    const { id: _id, position: _position, hidden: _hidden, ...effect } = mod;
    if (collector) {
      const [id, player] = collector;
      collectPlayerMod(context, id, player, mod, effect);
    } else {
      collectEnemyMod(context, enemyIndex, mod, effect);
    }
    context.changed = true;
  }
  if (retained) context.arenaMods = retained;
}

function averageMagnetism(previous: Character | undefined, current: Character, dt: number): number {
  let result = current.magnetism;
  if (previous) {
    for (const mod of previous.mods) {
      if (typeof mod.magnetism === "number" && mod.time <= dt) {
        result += mod.magnetism * (mod.time / dt);
      }
    }
  }
  return Math.max(0, result);
}

function moveArenaMods(context: AdvanceContext) {
  const { state, dt } = context;
  if (dt === 0) return;
  const players = [...context.activePlayers].map(([id, player]) => ({
    character: player,
    previous:
      state.activePlayers.get(id)?.respawnVersion === player.respawnVersion
        ? state.activePlayers.get(id)
        : undefined,
    radius: characterBounds(player.size, PLAYER_RADIUS, 9).radius,
  }));
  const enemies = context.enemies.map((enemy) => ({
    character: enemy,
    previous: state.enemies.find((old) => old.id === enemy.id),
    radius: characterBounds(enemy.size, ENEMY_RADIUS, 12).radius,
  }));
  const characters = [...players, ...enemies];
  const sources = characters.map(({ character, previous }) => {
    const magnetism = Math.max(0, character.magnetism, previous?.magnetism ?? 0);
    return {
      position: character.position,
      magnetism,
      fraction: magnetism > 0 ? averageMagnetism(previous, character, dt) / magnetism : 0,
    };
  });
  if (!sources.some((source) => source.magnetism > 0) && !state.pickupVelocities.size) return;
  const collectors = characters.map(({ character, radius }) => ({
    position: character.position,
    radius,
  }));
  const velocities = new Map<string, Position>();
  const mods = context.arenaMods ?? state.arenaMods;
  const moved = mods.map((mod) => {
    const velocity = state.pickupVelocities.get(mod.id) ?? { x: 0, y: 0 };
    const next = advanceMagneticPickup(mod.position, velocity, sources, collectors, dt);
    if (Math.hypot(next.velocity.x, next.velocity.y) > 0.001) velocities.set(mod.id, next.velocity);
    if (next.position.x === mod.position.x && next.position.y === mod.position.y) return mod;
    context.changed = true;
    return { ...mod, position: next.position };
  });
  context.pickupVelocities = velocities;
  if (context.changed && moved.some((mod, index) => mod !== mods[index])) context.arenaMods = moved;
}

function updateCurse(context: AdvanceContext) {
  const { state, activePlayers, dt, random } = context;
  if (gameOutcome({ ...state, activePlayers })) {
    context.curse = { cursedPlayerId: null, immunity: new Map() };
    if (state.curse.cursedPlayerId !== null || state.curse.immunity.size > 0) {
      context.changed = true;
    }
    return;
  }
  let previousCurse = context.curse;
  if (context.cursedEliminated || context.cursedRespawned) {
    const survivors = [...activePlayers.keys()];
    const otherSurvivors = context.cursedEliminated
      ? survivors
      : survivors.filter((id) => id !== context.curse.cursedPlayerId);
    previousCurse = {
      cursedPlayerId: randomPlayerId(otherSurvivors.length ? otherSurvivors : survivors, random),
      immunity: context.cursedEliminated ? new Map() : context.curse.immunity,
    };
  }
  const curse = advanceCurse(
    previousCurse,
    [...activePlayers].map(([id, player]) => ({
      id,
      position: player.position,
      size: player.size,
      shielded: isShielded(player),
    })),
    dt,
  );
  context.curse = curse;
  if (curse.cursedPlayerId !== state.curse.cursedPlayerId) {
    context.changed = true;
    if (curse.cursedPlayerId)
      (context.events ??= []).push({
        type: "player_cursed",
        id: curse.cursedPlayerId,
      });
  }
}

function advanceEnemySchedule(
  context: AdvanceContext,
  schedule: EnemySchedule,
  index: number,
  occupied: SpawnObstacle[],
): EnemySchedule {
  let remaining = schedule.remaining - context.dt;
  while (remaining <= 1e-9) {
    const definition = resolveChoice(schedule.definition, context.random);
    const size = sampleIsh(definition.size ?? DEFAULT_CHARACTER_SIZE, context.random);
    const bounds = characterBounds(size, ENEMY_RADIUS, 12, context.wallInset);
    const position = trySafeSpawn(bounds.radius, occupied, context.random, bounds);
    if (!position) {
      (context.events ??= []).push({
        type: "enemy_spawn_blocked",
        schedule: index + 1,
      });
      remaining = sampleIsh(schedule.interval, context.random);
      break;
    }
    if (context.nextEnemyId >= Number.MAX_SAFE_INTEGER)
      throw new Error("Enemy spawn ID limit exceeded.");
    const id = `enemy-${context.nextEnemyId++}`;
    occupied.push({ position, radius: bounds.radius });
    context.enemies = [
      ...context.enemies,
      spawnEnemy(definition, id, position, size, context.random),
    ];
    (context.events ??= []).push({ type: "enemy_spawned", id });
    remaining += sampleIsh(schedule.interval, context.random);
    context.changed = true;
  }
  return { ...schedule, remaining };
}

function advanceEnemySchedules(context: AdvanceContext) {
  const { state, activePlayers } = context;
  if (context.enemySchedules.length > 0 && !gameOutcome({ ...state, activePlayers })) {
    const occupied: SpawnObstacle[] = [
      ...Array.from(activePlayers.values(), ({ position, size }) => ({
        position,
        radius: characterBounds(size, PLAYER_RADIUS, 9).radius,
      })),
      ...context.enemies.map(({ position, size }) => ({
        position,
        radius: characterBounds(size, ENEMY_RADIUS, 12).radius,
      })),
    ];
    context.enemySchedules = context.enemySchedules.map((schedule, index) =>
      advanceEnemySchedule(context, schedule, index, occupied),
    );
  }
}

function advanceModSchedule(context: AdvanceContext, schedule: ModSchedule): ModSchedule {
  let remaining = schedule.remaining - context.dt;
  while (remaining <= 1e-9) {
    if (context.nextModId >= Number.MAX_SAFE_INTEGER)
      throw new Error("Mod spawn ID limit exceeded.");
    (context.arenaMods ??= [...context.state.arenaMods]).push(
      spawnArenaMod(
        schedule.definition,
        `mod-${context.nextModId++}`,
        context.random,
        context.wallInset,
      ),
    );
    remaining += sampleIsh(schedule.interval, context.random);
    context.changed = true;
  }
  return { ...schedule, remaining };
}

function advanceModSchedules(context: AdvanceContext) {
  const { state, activePlayers } = context;
  if (context.modSchedules.length > 0 && !gameOutcome({ ...state, activePlayers })) {
    context.modSchedules = context.modSchedules.map((schedule) =>
      advanceModSchedule(context, schedule),
    );
  }
}

export function advanceGame(
  state: GameState,
  inputs: ReadonlyMap<string, MovementInput>,
  dt: number,
  random: () => number,
): {
  state: GameState;
  changed: boolean;
  events: readonly GameEvent[];
  impacts: readonly EnemyImpact[];
  collections: readonly PickupCollection[];
} {
  validateElapsedTime(state, dt);
  const wallInset = state.squeeze
    ? Math.min(state.squeeze.limit, (state.wallInset ?? 0) + state.squeeze.speed * dt)
    : 0;
  const context: AdvanceContext = {
    state,
    inputs,
    dt,
    wallInset,
    random,
    activePlayers: new Map(state.activePlayers),
    health: new Map(state.health),
    enemies: state.enemies,
    arenaMods: undefined,
    pickupVelocities: state.pickupVelocities,
    enemySchedules: state.enemySchedules,
    nextEnemyId: state.nextEnemyId,
    modSchedules: state.modSchedules,
    nextModId: state.nextModId,
    curse: state.curse,
    changed: wallInset !== (state.wallInset ?? 0),
    cursedEliminated: false,
    cursedRespawned: false,
    events: undefined,
    impacts: undefined,
    collections: undefined,
  };
  advancePlayers(context);
  processEnemyHits(context, advanceEnemyMovement(context));
  collectArenaMods(context);
  moveArenaMods(context);
  collectArenaMods(context);
  updateCurse(context);
  advanceEnemySchedules(context);
  advanceModSchedules(context);
  const arenaMods = context.arenaMods ?? state.arenaMods;
  let pickupVelocities = context.pickupVelocities;
  if (pickupVelocities.size && context.arenaMods) {
    const remaining = new Set(arenaMods.map((mod) => mod.id));
    pickupVelocities = new Map([...pickupVelocities].filter(([id]) => remaining.has(id)));
  }
  const eliminated = context.events?.flatMap((event) =>
    event.type === "player_eliminated" ? [event.id] : [],
  );
  return {
    state: {
      ...state,
      ...(state.squeeze && { wallInset }),
      ...(eliminated?.length && { lastEliminated: eliminated }),
      ...(state.flagHeld && {
        flagHeld: holdFlag(state.flagHeld, context.curse.cursedPlayerId, dt),
      }),
      activePlayers: context.activePlayers,
      health: context.health,
      enemies: context.enemies,
      enemySchedules: context.enemySchedules,
      nextEnemyId: context.nextEnemyId,
      modSchedules: context.modSchedules,
      nextModId: context.nextModId,
      arenaMods,
      pickupVelocities,
      curse: context.curse,
    },
    changed: context.changed,
    events: context.events ?? NO_EVENTS,
    impacts: context.impacts ?? NO_IMPACTS,
    collections: context.collections ?? NO_COLLECTIONS,
  };
}
