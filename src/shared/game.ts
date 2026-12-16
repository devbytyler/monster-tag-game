import { safeSpawn, trySafeSpawn, type Position, type SpawnObstacle } from "./arena";
import { addCharacterMod, clearCharacterMods, isStatLocked } from "./character";
import { chance } from "./chance";
import { advanceCurse, type CurseState } from "./curse";
import { advanceEnemies, ENEMY_RADIUS, type Enemy, type EnemyImpact } from "./enemy";
import { every, type Every } from "./every";
import { ish, sampleIsh, type Ish } from "./ish";
import { advanceMagneticPickup } from "./magnetism";
import type { Character } from "./character";
import {
  createArenaMods,
  prepareModDefinitions,
  spawnArenaMod,
  touchesMod,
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
  PLAYER_RADIUS,
  type MovementInput,
  type Player,
} from "./player";
import { choiceOptions, resolveChoice, sample, type Choice } from "./sample";

export interface GameState {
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
};

type EnemyDefinition = {
  name?: string;
  velocity: number | Ish;
  acceleration?: number | Ish;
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
  enemies: Iterable<EnemyChoice | Every<EnemyChoice>>;
  mods: ModDefinitions;
}

export const DEFAULT_GAME_CONFIG: GameConfig = {
  enemies: [
    every(
      ish(8),
      sample(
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
        ].map((name) => ({ name, velocity: ish(25), acceleration: ish(2) })),
      ),
    ),
  ],
  mods: [
    every(
      ish(5),
      sample([
        { name: "shield", health: null, time: 10, hidden: chance(0.4) },
        { name: "haste", velocity: 50, time: 15, hidden: chance(0.4) },
        { name: "invisibility", visible: false, time: 15, hidden: chance(0.4) },
        { name: "magnetism", magnetism: 1, time: 10, hidden: chance(0.4) },
        { name: "life", health: 1, time: null, hidden: chance(0.6) },
        { name: "snare", velocity: -999, time: 3, hidden: chance(0.6) },
        { name: "disorientation", reverseControls: true, time: 5, hidden: chance(0.6) },
      ]),
    ),
  ],
};

const NO_MOVEMENT: MovementInput = { x: 0, y: 0 };
const NO_EVENTS: readonly GameEvent[] = [];
const NO_IMPACTS: readonly EnemyImpact[] = [];
const NO_COLLECTIONS: readonly PickupCollection[] = [];

function validateEnemy({
  name = "enemy",
  velocity: velocityConfig,
  acceleration: accelerationConfig = 10,
}: EnemyDefinition) {
  const minVelocity =
    typeof velocityConfig === "number"
      ? velocityConfig
      : ish(velocityConfig.value, velocityConfig.spread).value - velocityConfig.spread;
  const minAcceleration =
    typeof accelerationConfig === "number"
      ? accelerationConfig
      : ish(accelerationConfig.value, accelerationConfig.spread).value - accelerationConfig.spread;
  if (
    !name.trim() ||
    !Number.isFinite(minVelocity) ||
    minVelocity < 0 ||
    !Number.isFinite(minAcceleration) ||
    minAcceleration < 0
  ) {
    throw new Error("Invalid enemy configuration.");
  }
}

function validateEnemyChoice(choice: EnemyChoice) {
  for (const definition of choiceOptions(choice)) validateEnemy(definition);
}

function spawnEnemy(
  choice: EnemyChoice,
  id: string,
  position: Position,
  random: () => number,
): Enemy {
  const {
    name = "enemy",
    velocity: velocityConfig,
    acceleration: accelerationConfig = 10,
  } = resolveChoice(choice, random);
  const velocity = sampleIsh(velocityConfig, random);
  const acceleration = sampleIsh(accelerationConfig, random);
  return {
    id,
    name: name.trim(),
    velocity,
    acceleration,
    magnetism: 0,
    visible: true,
    position,
    mods: [],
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
      const position = safeSpawn(ENEMY_RADIUS, occupied, random);
      occupied.push({ position, radius: ENEMY_RADIUS });
      enemies.push(spawnEnemy(entry, `enemy-${enemies.length + 1}`, position, random));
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
    health.set(player.id, player.health);
    const position = safeSpawn(PLAYER_RADIUS, occupied, random);
    occupied.push({ position, radius: PLAYER_RADIUS });
    activePlayers.set(player.id, {
      position,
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
  const activePlayers = new Map<string, Player>();
  const health = new Map<string, number>();
  for (const player of players) {
    if (
      player.acceleration !== undefined &&
      (!Number.isFinite(player.acceleration) || player.acceleration < 0)
    ) {
      throw new Error(`Invalid player acceleration for ${player.id}.`);
    }
    health.set(player.id, player.health);
    if (player.health > 0 && player.position) {
      activePlayers.set(player.id, {
        position: clampPlayerPosition(player.position),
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
  const occupied = Array.from(activePlayers.values(), ({ position }) => ({
    position,
    radius: PLAYER_RADIUS,
  }));
  return {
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

export function gameOutcome(state: GameState): { winnerId: string | null } | null {
  if (state.activePlayers.size === 0) return { winnerId: null };
  if (state.multiplayer && state.activePlayers.size === 1) {
    return { winnerId: state.activePlayers.keys().next().value ?? null };
  }
  return null;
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
    (state.enemySchedules.length > 0 || state.modSchedules.length > 0) &&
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
    let character = advancePlayer({ ...player, health: remaining }, input ?? NO_MOVEMENT, dt);
    if (character.health > 0 && character.health < remaining) {
      character = clearCharacterMods(character);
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
    if (character.mods.length !== player.mods.length || character.velocity !== player.velocity)
      context.changed = true;
    if (character.stamina !== player.stamina || character.exhaustion !== player.exhaustion)
      context.changed = true;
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
    })),
    state.curse.cursedPlayerId,
    dt,
  );
  if (
    enemyResult.enemies.some(
      (enemy, index) =>
        enemy.position.x !== state.enemies[index].position.x ||
        enemy.position.y !== state.enemies[index].position.y ||
        enemy.velocity !== state.enemies[index].velocity ||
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
    if (isStatLocked(player, "health")) continue;
    (context.impacts ??= []).push({
      playerPosition: player.position,
      enemyPosition,
    });
    const afterHit = remaining - 1;
    const cleared = afterHit > 0 ? clearCharacterMods({ ...player, health: afterHit }) : null;
    const remainingHealth = cleared?.health ?? afterHit;
    health.set(id, Math.max(0, remainingHealth));
    if (remainingHealth <= 0) {
      activePlayers.delete(id);
      (context.events ??= []).push({ type: "player_eliminated", id });
      if (id === state.curse.cursedPlayerId) context.cursedEliminated = true;
    } else {
      if (!cleared) throw new Error(`Missing surviving player ${id}`);
      const { health: _health, ...survivor } = cleared;
      const occupied = context.enemies.map(({ position }) => ({
        position,
        radius: ENEMY_RADIUS,
      }));
      for (const [otherId, other] of activePlayers) {
        if (otherId !== id) occupied.push({ position: other.position, radius: PLAYER_RADIUS });
      }
      activePlayers.set(id, {
        ...survivor,
        position: safeSpawn(PLAYER_RADIUS, occupied, random),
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
    if (touchesMod(entry[1].position, PLAYER_RADIUS, mod)) {
      collector = entry;
      break;
    }
  }
  const enemyIndex = collector
    ? -1
    : context.enemies.findIndex((enemy) => touchesMod(enemy.position, ENEMY_RADIUS, mod));
  return { collector, enemyIndex };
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
  let character = addCharacterMod({ ...player, health: remaining }, effect);
  if (character.health > 0 && character.health < remaining) {
    character = clearCharacterMods(character);
  }
  const { health: updatedHealth, ...updatedPlayer } = character;
  if (updatedHealth <= 0) {
    context.health.set(id, 0);
    context.activePlayers.delete(id);
    context.events.push({ type: "player_eliminated", id });
    if (id === context.state.curse.cursedPlayerId) context.cursedEliminated = true;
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
    index === enemyIndex ? addCharacterMod(enemy, effect) : enemy,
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
    radius: PLAYER_RADIUS,
  }));
  const enemies = context.enemies.map((enemy) => ({
    character: enemy,
    previous: state.enemies.find((old) => old.id === enemy.id),
    radius: ENEMY_RADIUS,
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
  let previousCurse = state.curse;
  if (context.cursedEliminated || context.cursedRespawned) {
    const survivors = [...activePlayers.keys()];
    const otherSurvivors = context.cursedEliminated
      ? survivors
      : survivors.filter((id) => id !== state.curse.cursedPlayerId);
    previousCurse = {
      cursedPlayerId: randomPlayerId(otherSurvivors.length ? otherSurvivors : survivors, random),
      immunity: context.cursedEliminated ? new Map() : state.curse.immunity,
    };
  }
  const curse = advanceCurse(
    previousCurse,
    [...activePlayers].map(([id, player]) => ({
      id,
      position: player.position,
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
    const position = trySafeSpawn(ENEMY_RADIUS, occupied, context.random);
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
    occupied.push({ position, radius: ENEMY_RADIUS });
    context.enemies = [
      ...context.enemies,
      spawnEnemy(schedule.definition, id, position, context.random),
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
      ...Array.from(activePlayers.values(), ({ position }) => ({
        position,
        radius: PLAYER_RADIUS,
      })),
      ...context.enemies.map(({ position }) => ({
        position,
        radius: ENEMY_RADIUS,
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
      spawnArenaMod(schedule.definition, `mod-${context.nextModId++}`, context.random),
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
  const context: AdvanceContext = {
    state,
    inputs,
    dt,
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
    changed: false,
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
  return {
    state: {
      ...state,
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
