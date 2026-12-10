import { safeSpawn, type Position, type SpawnObstacle } from "./arena";
import { addCharacterMod, isStatLocked } from "./character";
import { advanceCurse, type CurseState } from "./curse";
import { advanceEnemies, ENEMY_RADIUS, type Enemy, type EnemyImpact } from "./enemy";
import { ish, sampleIsh, type Ish } from "./ish";
import { createArenaMods, touchesMod, type ArenaMod, type Mod } from "./mod";
import {
  advancePlayer,
  PLAYER_ACCELERATION,
  PLAYER_RADIUS,
  type MovementInput,
  type Player,
} from "./player";

export interface GameState {
  activePlayers: ReadonlyMap<string, Player>;
  health: ReadonlyMap<string, number>;
  enemies: readonly Enemy[];
  arenaMods: readonly ArenaMod[];
  curse: CurseState;
  multiplayer: boolean;
}

export type GameEvent =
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

export interface GameConfig {
  enemies: readonly { id: string; velocity: number | Ish; acceleration?: number | Ish }[];
  mods: readonly Mod[];
}

export const DEFAULT_GAME_CONFIG: GameConfig = {
  enemies: [
    { id: "enemy-1", velocity: ish(50), acceleration: ish(2.5) },
    { id: "enemy-2", velocity: ish(50), acceleration: ish(2.5) },
    { id: "enemy-3", velocity: ish(50), acceleration: ish(2.5) },
    { id: "enemy-4", velocity: ish(50), acceleration: ish(2.5) },
    { id: "enemy-5", velocity: ish(50), acceleration: ish(2.5) },
  ],
  mods: [
    { name: "haste", stat: "velocity", amount: 50, time: 10 },
    { name: "haste", stat: "velocity", amount: 50, time: 10 },
    { name: "haste", stat: "velocity", amount: 50, time: 10 },
    { name: "haste", stat: "velocity", amount: 50, time: 10 },
    { name: "life", stat: "health", amount: 1, time: null },
    { name: "shield", stat: "health", amount: null, time: 10 },
    { name: "drag", stat: "velocity", amount: -50, time: 10 },
  ],
};

const NO_MOVEMENT: MovementInput = { x: 0, y: 0 };
const NO_EVENTS: readonly GameEvent[] = [];
const NO_IMPACTS: readonly EnemyImpact[] = [];

function initialEnemies(
  definitions: GameConfig["enemies"],
  occupied: SpawnObstacle[],
  random: () => number,
): Enemy[] {
  const ids = new Set<string>();
  return definitions.map(
    ({ id, velocity: velocityConfig, acceleration: accelerationConfig = 10 }) => {
      const minVelocity =
        typeof velocityConfig === "number"
          ? velocityConfig
          : ish(velocityConfig.value, velocityConfig.spread).value - velocityConfig.spread;
      const minAcceleration =
        typeof accelerationConfig === "number"
          ? accelerationConfig
          : ish(accelerationConfig.value, accelerationConfig.spread).value -
            accelerationConfig.spread;
      if (
        !id ||
        ids.has(id) ||
        !Number.isFinite(minVelocity) ||
        minVelocity < 0 ||
        !Number.isFinite(minAcceleration) ||
        minAcceleration < 0
      ) {
        throw new Error(`Invalid enemy configuration for ${id}.`);
      }
      ids.add(id);
      const position = safeSpawn(ENEMY_RADIUS, occupied, random);
      occupied.push({ position, radius: ENEMY_RADIUS });
      const velocity = sampleIsh(velocityConfig, random);
      const acceleration = sampleIsh(accelerationConfig, random);
      return {
        id,
        velocity,
        acceleration,
        position,
        mods: [],
      };
    },
  );
}

function randomPlayerId(ids: readonly string[], random: () => number): string | null {
  return ids.length ? ids[Math.floor(random() * ids.length)] : null;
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
      mods: [],
      respawnVersion: 0,
    });
  }
  return {
    activePlayers,
    health,
    enemies: initialEnemies(config.enemies, occupied, random),
    arenaMods: createArenaMods(config.mods, random),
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
        position: player.position,
        velocity: player.velocity,
        acceleration: player.acceleration ?? PLAYER_ACCELERATION,
        mods: [],
        respawnVersion: 0,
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
    enemies: initialEnemies(config.enemies, occupied, random),
    arenaMods: createArenaMods(config.mods, random),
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
  const immunity = new Map(state.curse.immunity);
  immunity.delete(id);
  const cursedPlayerId =
    state.curse.cursedPlayerId === id
      ? randomPlayerId([...activePlayers.keys()], random)
      : state.curse.cursedPlayerId;
  return {
    ...state,
    activePlayers,
    health,
    curse: { cursedPlayerId, immunity },
  };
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
} {
  const activePlayers = new Map(state.activePlayers);
  const health = new Map(state.health);
  let changed = false;
  let cursedEliminated = false;
  let events: GameEvent[] | undefined;
  let impacts: EnemyImpact[] | undefined;
  for (const [id, player] of activePlayers) {
    const input = inputs.get(id);
    const remaining = health.get(id);
    if (remaining === undefined || remaining <= 0) {
      throw new Error(`Missing active health for ${id}`);
    }
    const character = advancePlayer({ ...player, health: remaining }, input ?? NO_MOVEMENT, dt);
    const { health: updatedHealth, ...updatedPlayer } = character;
    if (updatedHealth <= 0) {
      health.set(id, 0);
      activePlayers.delete(id);
      (events ??= []).push({ type: "player_eliminated", id });
      if (id === state.curse.cursedPlayerId) cursedEliminated = true;
      changed = true;
      continue;
    }
    health.set(id, updatedHealth);
    const next = character.position;
    if (next.x !== player.position.x || next.y !== player.position.y) {
      changed = true;
    }
    if (character.mods.length !== player.mods.length || character.velocity !== player.velocity)
      changed = true;
    activePlayers.set(id, updatedPlayer);
  }
  const enemyResult = advanceEnemies(
    state.enemies,
    [...activePlayers].map(([id, player]) => ({
      id,
      position: player.position,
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
    changed = true;
  let enemies = enemyResult.enemies;
  for (const { id, enemyPosition } of enemyResult.hits) {
    const remaining = health.get(id);
    if (remaining === undefined || remaining <= 0) {
      throw new Error(`Missing active health for ${id}`);
    }
    const player = activePlayers.get(id);
    if (!player) throw new Error(`Missing active player ${id}`);
    if (isStatLocked(player, "health")) continue;
    (impacts ??= []).push({ playerPosition: player.position, enemyPosition });
    health.set(id, Math.max(0, remaining - 1));
    if (remaining <= 1) {
      activePlayers.delete(id);
      (events ??= []).push({ type: "player_eliminated", id });
      if (id === state.curse.cursedPlayerId) cursedEliminated = true;
    } else {
      const occupied = enemies.map(({ position }) => ({
        position,
        radius: ENEMY_RADIUS,
      }));
      for (const [otherId, other] of activePlayers) {
        if (otherId !== id) occupied.push({ position: other.position, radius: PLAYER_RADIUS });
      }
      activePlayers.set(id, {
        ...player,
        position: safeSpawn(PLAYER_RADIUS, occupied, random),
        respawnVersion: player.respawnVersion + 1,
      });
      (events ??= []).push({ type: "player_respawned", id });
    }
    changed = true;
  }
  let arenaMods: ArenaMod[] | undefined;
  for (let index = 0; index < state.arenaMods.length; index++) {
    const mod = state.arenaMods[index];
    let collector: [string, Player] | undefined;
    for (const entry of activePlayers) {
      if (touchesMod(entry[1].position, PLAYER_RADIUS, mod)) {
        collector = entry;
        break;
      }
    }
    const enemyIndex = collector
      ? -1
      : enemies.findIndex((enemy) => touchesMod(enemy.position, ENEMY_RADIUS, mod));
    if (!collector && enemyIndex === -1) {
      arenaMods?.push(mod);
      continue;
    }
    arenaMods ??= state.arenaMods.slice(0, index);
    const { id: _id, position: _position, ...effect } = mod;
    if (collector) {
      const [id, player] = collector;
      (events ??= []).push({
        type: "pickup_collected",
        collector: "player",
        id,
        pickup: mod.name,
      });
      const remaining = health.get(id);
      if (remaining === undefined || remaining <= 0) {
        throw new Error(`Missing active health for ${id}`);
      }
      const { health: updatedHealth, ...updatedPlayer } = addCharacterMod(
        { ...player, health: remaining },
        effect,
      );
      if (updatedHealth <= 0) {
        health.set(id, 0);
        activePlayers.delete(id);
        events.push({ type: "player_eliminated", id });
        if (id === state.curse.cursedPlayerId) cursedEliminated = true;
      } else {
        health.set(id, updatedHealth);
        activePlayers.set(id, updatedPlayer);
      }
    } else {
      (events ??= []).push({
        type: "pickup_collected",
        collector: "enemy",
        id: enemies[enemyIndex].id,
        pickup: mod.name,
      });
      enemies = enemies.map((enemy, index) =>
        index === enemyIndex ? addCharacterMod(enemy, effect) : enemy,
      );
    }
    changed = true;
  }
  const previousCurse = cursedEliminated
    ? {
        cursedPlayerId: randomPlayerId([...activePlayers.keys()], random),
        immunity: new Map(),
      }
    : state.curse;
  const curse = advanceCurse(
    previousCurse,
    [...activePlayers].map(([id, player]) => ({
      id,
      position: player.position,
    })),
    dt,
  );
  if (curse.cursedPlayerId !== state.curse.cursedPlayerId) {
    changed = true;
    if (curse.cursedPlayerId)
      (events ??= []).push({ type: "player_cursed", id: curse.cursedPlayerId });
  }
  return {
    state: {
      ...state,
      activePlayers,
      health,
      enemies,
      arenaMods: arenaMods ?? state.arenaMods,
      curse,
    },
    changed,
    events: events ?? NO_EVENTS,
    impacts: impacts ?? NO_IMPACTS,
  };
}
