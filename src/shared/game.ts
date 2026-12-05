import type { Position } from "./arena";
import { addCharacterMod, advanceCharacterMods } from "./character";
import { advanceCurse, type CurseState } from "./curse";
import { advanceEnemies, ENEMY_RADIUS, ENEMY_SPAWN, ENEMY_SPEED, type Enemy } from "./enemy";
import { createArenaMods, touchesMod, type ArenaMod } from "./mod";
import {
  clampPlayerPosition,
  movePlayer,
  PLAYER_RADIUS,
  randomPlayerPosition,
  type MovementInput,
  type Player,
} from "./player";

export interface GameState {
  activePlayers: ReadonlyMap<string, Player>;
  lives: ReadonlyMap<string, number>;
  enemies: readonly Enemy[];
  arenaMods: readonly ArenaMod[];
  curse: CurseState;
  resetVersion: number;
  multiplayer: boolean;
}

type GamePlayer = { id: string; lives: number; velocity: number };

function spawnPosition(random: () => number): Position {
  let position = randomPlayerPosition(random);
  if (
    Math.hypot(position.x - ENEMY_SPAWN.x, position.y - ENEMY_SPAWN.y) <
    PLAYER_RADIUS + ENEMY_RADIUS + 30
  ) {
    position = clampPlayerPosition({
      x: position.x,
      y: position.y + (position.y >= ENEMY_SPAWN.y ? 60 : -60),
    });
  }
  return position;
}

function initialEnemies(): Enemy[] {
  return [{ id: "enemy-1", velocity: ENEMY_SPEED, position: { ...ENEMY_SPAWN }, mods: [] }];
}

function randomPlayerId(ids: readonly string[], random: () => number): string | null {
  return ids.length ? ids[Math.floor(random() * ids.length)] : null;
}

export function createGame(players: readonly GamePlayer[], random: () => number): GameState {
  if (players.length === 0) throw new Error("Cannot start a game without players.");
  const cursedPlayerId = randomPlayerId(
    players.map((player) => player.id),
    random,
  );
  const activePlayers = new Map<string, Player>();
  const lives = new Map<string, number>();
  for (const player of players) {
    lives.set(player.id, player.lives);
    activePlayers.set(player.id, {
      position: spawnPosition(random),
      velocity: player.velocity,
      mods: [],
    });
  }
  return {
    activePlayers,
    lives,
    enemies: initialEnemies(),
    arenaMods: createArenaMods(random),
    curse: { cursedPlayerId, immunity: new Map() },
    resetVersion: 0,
    multiplayer: players.length > 1,
  };
}

export function restoreGame(
  players: readonly (GamePlayer & { position: Position | null; isCursed: boolean })[],
  multiplayer: boolean,
  random: () => number,
): GameState {
  const activePlayers = new Map<string, Player>();
  const lives = new Map<string, number>();
  for (const player of players) {
    lives.set(player.id, player.lives);
    if (player.lives > 0 && player.position) {
      activePlayers.set(player.id, {
        position: player.position,
        velocity: player.velocity,
        mods: [],
      });
    }
  }
  const survivors = players.filter((player) => player.lives > 0);
  return {
    activePlayers,
    lives,
    enemies: initialEnemies(),
    arenaMods: createArenaMods(random),
    curse: {
      cursedPlayerId:
        survivors.find((player) => player.isCursed)?.id ??
        randomPlayerId(
          survivors.map((player) => player.id),
          random,
        ),
      immunity: new Map(),
    },
    resetVersion: 0,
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
  const lives = new Map(state.lives);
  if (reason === "forfeit") lives.set(id, 0);
  else lives.delete(id);
  const immunity = new Map(state.curse.immunity);
  immunity.delete(id);
  const cursedPlayerId =
    state.curse.cursedPlayerId === id
      ? randomPlayerId([...activePlayers.keys()], random)
      : state.curse.cursedPlayerId;
  return { ...state, activePlayers, lives, curse: { cursedPlayerId, immunity } };
}

export function advanceGame(
  state: GameState,
  inputs: ReadonlyMap<string, MovementInput>,
  dt: number,
  random: () => number,
): { state: GameState; changed: boolean; eliminatedIds: string[] } {
  const activePlayers = new Map(state.activePlayers);
  const lives = new Map(state.lives);
  let changed = false;
  for (const [id, player] of activePlayers) {
    const input = inputs.get(id);
    const { character, velocity } = advanceCharacterMods(player, dt);
    const next = input ? movePlayer(player.position, input, velocity, dt) : player.position;
    if (next.x !== player.position.x || next.y !== player.position.y) {
      changed = true;
    }
    if (character.mods.length !== player.mods.length) changed = true;
    activePlayers.set(id, { ...character, position: next });
  }
  const enemyResult = advanceEnemies(
    state.enemies,
    [...activePlayers].map(([id, player]) => ({ id, position: player.position })),
    state.curse.cursedPlayerId,
    dt,
  );
  if (
    enemyResult.enemies.some(
      (enemy, index) =>
        enemy.position.x !== state.enemies[index].position.x ||
        enemy.position.y !== state.enemies[index].position.y ||
        enemy.mods.length !== state.enemies[index].mods.length,
    )
  )
    changed = true;
  let enemies = enemyResult.enemies;
  let resetVersion = state.resetVersion;
  let resetPositions = false;
  let cursedEliminated = false;
  const eliminatedIds: string[] = [];
  for (const id of enemyResult.hitIds) {
    const remaining = lives.get(id);
    if (remaining === undefined || remaining <= 0) {
      throw new Error(`Missing active lives for ${id}`);
    }
    lives.set(id, remaining - 1);
    if (remaining === 1) {
      activePlayers.delete(id);
      eliminatedIds.push(id);
      if (id === state.curse.cursedPlayerId) cursedEliminated = true;
    } else {
      resetPositions = true;
    }
    changed = true;
  }
  if (resetPositions) {
    for (const [id, player] of activePlayers) {
      activePlayers.set(id, { ...player, position: spawnPosition(random) });
    }
    enemies = enemies.map((enemy) => ({ ...enemy, position: { ...ENEMY_SPAWN } }));
    resetVersion++;
  }
  const arenaMods: ArenaMod[] = [];
  for (const mod of state.arenaMods) {
    const effect = { type: mod.type, amount: mod.amount, remainingSeconds: mod.remainingSeconds };
    const collector = [...activePlayers].find(([, player]) =>
      touchesMod(player.position, PLAYER_RADIUS, mod),
    );
    if (collector) {
      const [id, player] = collector;
      activePlayers.set(id, addCharacterMod(player, effect));
      changed = true;
      continue;
    }
    const enemyIndex = enemies.findIndex((enemy) => touchesMod(enemy.position, ENEMY_RADIUS, mod));
    if (enemyIndex !== -1) {
      const enemy = enemies[enemyIndex];
      enemies = enemies.map((item, index) =>
        index === enemyIndex ? addCharacterMod(enemy, effect) : item,
      );
      changed = true;
    } else {
      arenaMods.push(mod);
    }
  }
  const previousCurse = cursedEliminated
    ? { cursedPlayerId: randomPlayerId([...activePlayers.keys()], random), immunity: new Map() }
    : state.curse;
  const curse = advanceCurse(
    previousCurse,
    [...activePlayers].map(([id, player]) => ({ id, position: player.position })),
    dt,
  );
  if (curse.cursedPlayerId !== state.curse.cursedPlayerId) changed = true;
  return {
    state: { ...state, activePlayers, lives, enemies, arenaMods, curse, resetVersion },
    changed,
    eliminatedIds,
  };
}
