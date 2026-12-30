import { Server, type Connection, type ConnectionContext } from "partyserver";
import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";
import { TICK_RATE, TICK_SECONDS, type Position } from "../shared/arena";
import { DEFAULT_CHARACTER_SIZE } from "../shared/character";
import type { EnemyImpact } from "../shared/enemy";
import { DEFAULT_FREE_PLAY_SETTINGS, type FreePlaySettings } from "../shared/freePlaySettings";
import { LEVEL_INTERMISSION_MS } from "../shared/levelIntro";
import type { PickupCollection } from "../shared/mod";
import { PLAYER_SKINS, type PlayerSkin } from "../shared/playerSkins";
import {
  PLAYER_ACCELERATION,
  PLAYER_DEFAULT_HEALTH,
  PLAYER_SPEED,
  MAX_STAMINA,
  playerMovementSpeed,
  type MovementInput,
} from "../shared/player";
import {
  advanceGame,
  createGame,
  gameOutcome,
  removeGamePlayer,
  restoreGame,
  roundWinners,
  type GameConfig,
  type GameEvent,
  type GameState,
} from "../shared/game";
import { freePlay, party, tutorial, zombies } from "../shared/games";
import {
  COMPACT_SNAPSHOT_VERSION,
  DELTA_SNAPSHOT_VERSION,
  ClientMessageSchema,
  MATCH_FEED_LIMIT,
  MATCH_FEED_PARAM,
  MATCH_FEED_VERSION,
  SNAPSHOT_VERSION_PARAM,
  canStartRoom,
  createRoomDelta,
  pickupMoves,
  type ClientMessage,
  type GameMode,
  type MatchFeedEntry,
  type RoomState,
  type ServerMessage,
} from "../shared/protocol";

const FULL_SNAPSHOT_INTERVAL = TICK_RATE;
const ARENA_READY_TIMEOUT_MS = 5000;
const DEFAULT_GAME_MODE: GameMode = "party";
const levelSets = { party, tutorial, zombies, freeplay: freePlay } satisfies Record<
  GameMode,
  (settings?: FreePlaySettings) => Iterable<GameConfig>
>;
// Modes where every round awards crowns and everyone returns for the next one.
const CROWN_MODES: ReadonlySet<GameMode> = new Set(["party", "freeplay"]);

type PlayerState = {
  compactSnapshots?: boolean;
  deltaSnapshots?: boolean;
  matchFeed?: boolean;
  name: string;
  skin?: PlayerSkin;
  ready: boolean;
  gameMode?: GameMode;
  freePlay?: FreePlaySettings;
  isCursed: boolean;
  position: Position | null;
  // Older hibernated connections may not have a velocity yet.
  velocity?: number;
  health: number;
  matchStartedAt?: number;
  matchParticipant?: boolean;
  crowns?: number;
  levelIndex?: number;
  levelStartedAt?: number;
};

function hasRunningTimers(game: GameState) {
  return (
    game.flagHeld !== undefined ||
    [...game.activePlayers.values()].some((player) => player.mods.length > 0)
  );
}

export class GameRoom extends Server<Env> {
  static options = { hibernate: true };

  private game: GameState | null = null;
  private matchStartedAt: number | null = null;
  private matchTick = 0;
  private levelIndex = 0;
  private gameMode: GameMode = DEFAULT_GAME_MODE;
  // Unset until someone changes the Free Play defaults.
  private freePlaySettings: FreePlaySettings | undefined;
  private levels = levelSets[DEFAULT_GAME_MODE]()[Symbol.iterator]();
  private levelStartedAt: number | null = null;
  private deltaBase: RoomState | null = null;
  private arenaStartId = 0;
  private pendingArena = new Set<string>();
  private arenaReadyTimer: ReturnType<typeof setTimeout> | null = null;
  private inputs = new Map<string, MovementInput>();
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private inputChanged = false;
  private compactFrames = FULL_SNAPSHOT_INTERVAL - 1;
  private matchFeed: MatchFeedEntry[] = [];

  private restoreMode() {
    for (const { state } of this.getConnections<PlayerState>()) {
      if (state?.gameMode) this.gameMode = state.gameMode;
      if (state?.freePlay) this.freePlaySettings = state.freePlay;
    }
  }

  onStart() {
    this.restoreMode();
    for (const connection of this.getConnections<PlayerState>()) {
      const state = connection.state;
      if (!state?.skin || PLAYER_SKINS.includes(state.skin)) continue;
      console.warn(`Replacing retired player skin "${state.skin}".`);
      connection.setState({ ...state, skin: PLAYER_SKINS[0] });
    }
    // Positions exist only after starting and survive hibernation on each socket.
    const players = this.getPlayers();
    const participants = [...this.getConnections<PlayerState>()].filter(
      (connection) =>
        connection.state?.position != null && connection.state.matchParticipant !== false,
    );
    if (participants.length > 0) {
      for (const connection of participants) {
        if (connection.state && connection.state.matchParticipant === undefined)
          connection.setState({ ...connection.state, matchParticipant: true });
      }
      this.levelIndex = participants[0].state?.levelIndex ?? 0;
      const config = this.restoreLevel(this.levelIndex);
      this.game = restoreGame(players, participants.length > 1, Math.random, config);
      this.matchStartedAt =
        participants.find((connection) => connection.state?.matchStartedAt !== undefined)?.state
          ?.matchStartedAt ?? Date.now();
      this.levelStartedAt = participants[0].state?.levelStartedAt ?? this.matchStartedAt;
      if (this.game.activePlayers.size === 0) this.finishGame();
      else if (this.roundOutcome()) this.finishRound();
      else {
        this.publishEvents(this.game.enemies.map(({ id }) => ({ type: "enemy_spawned", id })));
      }
      if (this.game) this.startLoop();
    }
  }

  private startLoop() {
    if (this.tickTimer !== null) return;
    let loopStartedAt = Date.now();
    const scheduleTick = () => {
      const deadline = loopStartedAt + ((this.matchTick + 1) * 1000) / TICK_RATE;
      this.tickTimer = setTimeout(tick, Math.max(1, Math.ceil(deadline - Date.now())));
    };
    const tick = () => {
      if (!this.game) throw new Error("Game loop running without a game.");
      if (Date.now() - loopStartedAt < ((this.matchTick + 1) * 1000) / TICK_RATE) {
        scheduleTick();
        return;
      }
      if (this.roundOutcome()) {
        this.matchTick++;
        this.finishRound();
        if (this.tickTimer !== null) scheduleTick();
        return;
      }
      if (this.inIntermission()) {
        this.matchTick++;
        scheduleTick();
        return;
      }
      // Discard long stalls rather than running an unbounded catch-up burst.
      if (Date.now() - loopStartedAt > ((this.matchTick + 2) * 1000) / TICK_RATE) {
        loopStartedAt = Date.now() - ((this.matchTick + 1) * 1000) / TICK_RATE;
      }
      const previousPickups = this.game.arenaMods;
      const result = advanceGame(this.game, this.inputs, TICK_SECONDS, Math.random);
      this.game = result.state;
      this.matchTick++;
      let eliminated = false;
      for (const event of result.events) {
        if (event.type === "player_eliminated") {
          this.inputs.delete(event.id);
          eliminated = true;
        }
      }
      this.publishEvents(result.events);
      const changed = this.inputChanged || result.changed;
      const refreshTimers = this.matchTick % TICK_RATE === 0 && hasRunningTimers(this.game);
      const impacts = result.impacts.length > 0 ? result.impacts : undefined;
      const collections = result.collections.length > 0 ? result.collections : undefined;
      this.inputChanged = false;
      if (this.roundOutcome()) this.finishRound(undefined, impacts, collections);
      else if (changed || refreshTimers) {
        if (
          eliminated ||
          collections ||
          pickupMoves(previousPickups, result.state.arenaMods) === null
        ) {
          this.broadcastRoomState(undefined, impacts, undefined, collections);
        } else {
          this.broadcastGameTick(result.events.length > 0, impacts, refreshTimers, previousPickups);
        }
      }
      if (this.tickTimer !== null) scheduleTick();
    };
    scheduleTick();
  }

  private inIntermission() {
    return this.levelStartedAt !== null && Date.now() < this.levelStartedAt;
  }

  private roundOutcome() {
    if (!this.game) return null;
    const elapsed =
      this.levelStartedAt === null ? 0 : Math.max(0, Date.now() - this.levelStartedAt);
    return gameOutcome(this.game, elapsed / 1000);
  }

  private nextLevel(): GameConfig | undefined {
    const next = this.levels.next();
    return next.done ? undefined : next.value;
  }

  private restoreLevel(index: number): GameConfig {
    if (!Number.isSafeInteger(index) || index < 0) throw new Error(`Invalid level index: ${index}`);
    this.levels = levelSets[this.gameMode](this.freePlaySettings)[Symbol.iterator]();
    let config: GameConfig | undefined;
    for (let level = 0; level <= index; level++) {
      config = this.nextLevel();
      if (!config) throw new Error(`Invalid level index: ${index}`);
    }
    if (!config) throw new Error(`Invalid level index: ${index}`);
    return config;
  }

  private updateRoundPlayers(participants: Connection<PlayerState>[]) {
    if (!this.game || this.levelStartedAt === null)
      throw new Error("Cannot update players before a round starts.");
    for (const connection of participants) {
      const state = connection.state;
      const player = this.game.activePlayers.get(connection.id);
      if (!state) throw new Error(`Missing round player ${connection.id}`);
      connection.setState({
        ...state,
        health: player ? PLAYER_DEFAULT_HEALTH : 0,
        position: player?.position ?? null,
        isCursed: connection.id === this.game.curse.cursedPlayerId,
        levelIndex: this.levelIndex,
        levelStartedAt: this.levelStartedAt,
      });
    }
  }

  private finishRound(
    excludeId?: string,
    impacts?: readonly EnemyImpact[],
    collections?: readonly PickupCollection[],
  ) {
    const outcome = this.roundOutcome();
    if (!this.game || !outcome) throw new Error("Cannot finish a round that is still in progress.");
    const scored = CROWN_MODES.has(this.gameMode);
    if (this.game.activePlayers.size === 0 && !scored) {
      this.finishGame(excludeId, impacts, collections);
      return;
    }
    const participants = [...this.getConnections<PlayerState>()].filter(
      (connection) => connection.id !== excludeId && connection.state?.matchParticipant,
    );
    const activePlayers = this.game.activePlayers;
    const continuing = scored
      ? participants
      : participants.filter((connection) => activePlayers.has(connection.id));
    if (scored) this.awardCrowns(participants);
    const nextConfig = this.nextLevel();
    if (!nextConfig || continuing.length === 0) {
      this.finishGame(excludeId, impacts, collections);
      return;
    }

    this.broadcastRoomState(this.getPlayers(excludeId), impacts, excludeId, collections);
    this.levelIndex++;
    this.levelStartedAt = Date.now() + LEVEL_INTERMISSION_MS;
    this.game = createGame(
      continuing.map((connection) => ({
        id: connection.id,
        health: PLAYER_DEFAULT_HEALTH,
        velocity: connection.state?.velocity ?? PLAYER_SPEED,
      })),
      Math.random,
      nextConfig,
    );
    this.inputs.clear();
    this.updateRoundPlayers(participants);
    this.broadcastRoomState(this.getPlayers(excludeId), undefined, excludeId);
    const cursedId = this.game.curse.cursedPlayerId;
    if (cursedId) this.publishEvents([{ type: "player_cursed", id: cursedId }]);
    this.publishEvents(this.game.enemies.map(({ id }) => ({ type: "enemy_spawned", id })));
  }

  private awardCrowns(participants: Connection<PlayerState>[]) {
    if (!this.game) throw new Error("Cannot award crowns before a round starts.");
    const winners = new Set(roundWinners(this.game));
    const entries: MatchFeedEntry[] = [];
    let id = this.matchFeed.at(-1)?.id ?? 0;
    for (const connection of participants) {
      const state = connection.state;
      if (!state || !winners.has(connection.id)) continue;
      connection.setState({ ...state, crowns: (state.crowns ?? 0) + 1 });
      const { flagSeconds } = this.projectPlayer(connection.id, state);
      entries.push({ id: ++id, type: "round_won", name: state.name, flagSeconds });
    }
    this.publishFeed(entries, this.feedSubscribers());
  }

  private feedSubscribers(excludeId?: string) {
    return [...this.getConnections<PlayerState>()].filter(
      (connection) => connection.id !== excludeId && connection.state?.matchFeed,
    );
  }

  // The game goes to whoever collected the most crowns; everyone tied for most shares it.
  private crownResult(excludeId?: string) {
    const participants = [...this.getConnections<PlayerState>()].flatMap(({ id, state }) =>
      id !== excludeId && state?.matchParticipant ? [state] : [],
    );
    const crowns = Math.max(0, ...participants.map((state) => state.crowns ?? 0));
    const [winner, ...coWinners] = crowns
      ? participants.filter((state) => state.crowns === crowns).map((state) => state.name)
      : [];
    return {
      winner: winner ?? null,
      ...(winner && { crowns }),
      ...(coWinners.length && { coWinners }),
    };
  }

  private finishGame(
    excludeId?: string,
    impacts?: readonly EnemyImpact[],
    collections?: readonly PickupCollection[],
  ) {
    if (!this.game) throw new Error("Cannot finish a game that has not started.");
    const outcome = this.roundOutcome();
    if (!outcome) throw new Error("Cannot finish a game that is still in progress.");
    const players = this.getPlayers(excludeId);
    const result = CROWN_MODES.has(this.gameMode)
      ? this.crownResult(excludeId)
      : { winner: players.find((player) => player.id === outcome.winnerId)?.name ?? null };
    this.broadcastRoomState(players, impacts, excludeId, collections);
    this.publishFeed(
      [{ id: (this.matchFeed.at(-1)?.id ?? 0) + 1, type: "game_over", ...result }],
      this.feedSubscribers(excludeId),
    );
    this.stopLoop();
    for (const connection of this.getConnections<PlayerState>()) {
      if (connection.id === excludeId || !connection.state) continue;
      const {
        matchStartedAt: _matchStartedAt,
        matchParticipant: _matchParticipant,
        levelIndex: _levelIndex,
        levelStartedAt: _levelStartedAt,
        ...player
      } = connection.state;
      connection.setState({
        ...player,
        ready: false,
        isCursed: false,
        position: null,
        health: PLAYER_DEFAULT_HEALTH,
      });
    }
    this.broadcastRoomState(this.getPlayers(excludeId));
  }

  private stopLoop() {
    if (this.tickTimer !== null) clearTimeout(this.tickTimer);
    this.clearArenaWait();
    this.tickTimer = null;
    this.game = null;
    this.matchStartedAt = null;
    this.matchTick = 0;
    this.levelIndex = 0;
    this.levels = levelSets[this.gameMode](this.freePlaySettings)[Symbol.iterator]();
    this.levelStartedAt = null;
    this.deltaBase = null;
    this.inputs.clear();
    this.inputChanged = false;
    this.matchFeed = [];
  }

  private clearArenaWait() {
    if (this.arenaReadyTimer !== null) clearTimeout(this.arenaReadyTimer);
    this.arenaReadyTimer = null;
    this.pendingArena.clear();
  }

  private cancelStart(message: string, excludeId?: string) {
    this.stopLoop();
    for (const player of this.getConnections<PlayerState>()) {
      if (player.id === excludeId || !player.state) continue;
      const health = player.state.health || PLAYER_DEFAULT_HEALTH;
      player.setState({ ...player.state, health, crowns: undefined });
    }
    this.broadcastRoomState(this.getPlayers(excludeId), undefined, excludeId);
    this.broadcast(
      JSON.stringify({ type: "error", message } satisfies ServerMessage),
      excludeId ? [excludeId] : [],
    );
  }

  private beginMatch(waitedForArena: boolean) {
    if (!this.game) throw new Error("Cannot start an unprepared match.");
    this.clearArenaWait();
    this.matchStartedAt = Date.now();
    this.levelStartedAt = this.matchStartedAt + LEVEL_INTERMISSION_MS;
    const sparse: Connection<PlayerState>[] = [];
    const legacy: Connection<PlayerState>[] = [];
    for (const player of this.getConnections<PlayerState>()) {
      if (!player.state) continue;
      const active = this.game.activePlayers.get(player.id);
      if (active) {
        player.setState({
          ...player.state,
          isCursed: player.id === this.game.curse.cursedPlayerId,
          position: active.position,
          matchStartedAt: this.matchStartedAt,
          levelStartedAt: this.levelStartedAt,
        });
      }
      (waitedForArena && player.state.deltaSnapshots ? sparse : legacy).push(player);
    }
    if (waitedForArena) {
      this.deltaBase = this.roomState(this.getPlayers());
      this.compactFrames = 0;
      this.sendToConnections(
        sparse,
        JSON.stringify({
          type: "match_live",
          levelStartedAtMs: LEVEL_INTERMISSION_MS,
        } satisfies ServerMessage),
      );
      if (legacy.length) this.sendToConnections(legacy, JSON.stringify(this.deltaBase));
    } else {
      this.broadcastRoomState();
    }
    const cursedId = this.game.curse.cursedPlayerId;
    if (cursedId) this.publishEvents([{ type: "player_cursed", id: cursedId }]);
    this.publishEvents(this.game.enemies.map(({ id }) => ({ type: "enemy_spawned", id })));
    this.startLoop();
  }

  private publishEvents(events: readonly GameEvent[], departing?: { id: string; name: string }) {
    if (events.length === 0) return;
    const names = new Map<string, string>();
    const enemyNames = new Map(this.game?.enemies.map(({ id, name }) => [id, name]));
    const subscribers: Connection<PlayerState>[] = [];
    for (const connection of this.getConnections<PlayerState>()) {
      if (!connection.state || connection.id === departing?.id) continue;
      names.set(connection.id, connection.state.name);
      if (connection.state.matchFeed) subscribers.push(connection);
    }
    if (departing) names.set(departing.id, departing.name);

    let id = this.matchFeed.at(-1)?.id ?? 0;
    const entries: MatchFeedEntry[] = [];
    for (const event of events) {
      if (event.type === "enemy_spawn_blocked") {
        console.warn(`No safe spawn position for scheduled enemy (rule ${event.schedule}).`);
        continue;
      }
      const name =
        event.type === "enemy_spawned" ||
        (event.type === "pickup_collected" && event.collector === "enemy")
          ? enemyNames.get(event.id)
          : names.get(event.id);
      if (name === undefined) {
        console.warn(`Missing name for match event: ${event.type} (${event.id})`);
        continue;
      }
      id++;
      const { id: _entityId, ...details } = event;
      entries.push({ ...details, id, name });
    }
    this.publishFeed(entries, subscribers);
  }

  private publishFeed(entries: MatchFeedEntry[], subscribers: Connection<PlayerState>[]) {
    if (entries.length === 0) return;
    this.matchFeed = [...this.matchFeed, ...entries].slice(-MATCH_FEED_LIMIT);
    if (subscribers.length > 0) {
      this.sendToConnections(
        subscribers,
        JSON.stringify({
          type: "match_feed",
          entries: entries.slice(-MATCH_FEED_LIMIT),
        } satisfies ServerMessage),
      );
    }
  }

  private removeMatchPlayer(id: string, name: string, reason: "forfeit" | "disconnect") {
    if (!this.game) return;
    const wasPlaying = this.game.activePlayers.has(id);
    const previousCurse = this.game.curse.cursedPlayerId;
    this.game = removeGamePlayer(this.game, id, reason, Math.random);
    if (wasPlaying) {
      const events: GameEvent[] = [{ type: "player_eliminated", id }];
      const cursedId = this.game.curse.cursedPlayerId;
      if (cursedId && cursedId !== previousCurse) {
        events.push({ type: "player_cursed", id: cursedId });
      }
      this.publishEvents(events, reason === "disconnect" ? { id, name } : undefined);
    }
  }

  private getPlayers(excludeId?: string): RoomState["players"] {
    const players: RoomState["players"] = [];
    for (const connection of this.getConnections<PlayerState>()) {
      const state = connection.state;
      if (connection.id !== excludeId && state)
        players.push(this.projectPlayer(connection.id, state));
    }
    return players;
  }

  private projectPlayer(id: string, state: PlayerState): RoomState["players"][number] {
    const game = this.game;
    const health = game?.health.get(id) ?? state.health;
    const active = game?.activePlayers.get(id);
    const movement = active
      ? {
          velocity: active.velocity,
          acceleration: active.acceleration,
          growth: active.growth,
          magnetism: active.magnetism,
          visible: active.visible,
          mods: [...active.mods],
          respawnVersion: active.respawnVersion,
          stamina: active.stamina,
          exhaustion: active.exhaustion,
          ensnared: active.ensnared,
          movementSpeed: playerMovementSpeed(
            active,
            this.inputs.get(id) ?? { x: 0, y: 0 },
            this.game?.wallInset,
          ),
          position: active.position,
        }
      : {
          velocity: state.velocity ?? PLAYER_SPEED,
          acceleration: PLAYER_ACCELERATION,
          magnetism: 0,
          visible: true,
          mods: [],
          respawnVersion: 0,
          stamina: MAX_STAMINA,
          exhaustion: 0,
          movementSpeed: 0,
          position: state.position,
        };
    return {
      size: active?.size ?? DEFAULT_CHARACTER_SIZE,
      id,
      name: state.name,
      skin: state.skin,
      ready: state.ready,
      crowns: state.crowns,
      isCursed: game ? id === game.curse.cursedPlayerId : state.isCursed,
      health,
      ...movement,
      position: health === 0 ? null : movement.position,
      ...(active &&
        game?.flagHeld && {
          flagSeconds: Math.round((game.flagHeld.get(id) ?? 0) * 10) / 10,
        }),
    };
  }

  private getEnemies(): RoomState["enemies"] {
    return (
      this.game?.enemies.map(({ idleAngle: _idleAngle, ...enemy }) => ({
        ...enemy,
        mods: [...enemy.mods],
      })) ?? []
    );
  }

  private getMatchElapsedMs() {
    return this.matchStartedAt === null ? undefined : Math.max(0, Date.now() - this.matchStartedAt);
  }

  private roomState(
    players: RoomState["players"],
    enemies = this.getEnemies(),
    impacts?: readonly EnemyImpact[],
    matchElapsedMs = this.getMatchElapsedMs(),
    collections?: readonly PickupCollection[],
  ): RoomState {
    return {
      type: "room_state",
      gameMode: this.gameMode,
      ...(this.gameMode === "freeplay" && {
        freePlay: this.freePlaySettings ?? DEFAULT_FREE_PLAY_SETTINGS,
      }),
      started: this.game !== null,
      level: this.game ? this.levelIndex + 1 : undefined,
      levelName: this.game?.levelName,
      levelBriefing: this.game?.levelBriefing,
      levelDuration: this.game?.duration,
      levelStartedAtMs:
        this.levelStartedAt !== null && this.matchStartedAt !== null
          ? Math.max(0, this.levelStartedAt - this.matchStartedAt)
          : undefined,
      matchElapsedMs,
      matchTick: matchElapsedMs === undefined ? undefined : this.matchTick,
      wallInset: this.game?.wallInset,
      arenaStartId: this.arenaReadyTimer === null ? undefined : this.arenaStartId,
      connections: players.length,
      arenaMods: this.game ? [...this.game.arenaMods] : [],
      enemies,
      players,
      impacts,
      collections,
    };
  }

  private broadcastRoomState(
    players = this.getPlayers(),
    impacts?: readonly EnemyImpact[],
    excludeId?: string,
    collections?: readonly PickupCollection[],
  ) {
    this.compactFrames = 0;
    this.deltaBase = this.roomState(players, undefined, impacts, undefined, collections);
    const message = JSON.stringify(this.deltaBase);
    if (excludeId) this.broadcast(message, [excludeId]);
    else this.broadcast(message);
  }

  private broadcastGameTick(
    event: boolean,
    impacts: readonly EnemyImpact[] | undefined,
    refreshTimers: boolean,
    previousPickups: GameState["arenaMods"],
  ) {
    const players: RoomState["players"] = [];
    const sparse: Connection<PlayerState>[] = [];
    const compact: Connection<PlayerState>[] = [];
    const legacy: Connection<PlayerState>[] = [];
    for (const connection of this.getConnections<PlayerState>()) {
      const { state: player } = connection;
      if (!player) continue;
      players.push(this.projectPlayer(connection.id, player));
      (player.deltaSnapshots ? sparse : player.compactSnapshots ? compact : legacy).push(
        connection,
      );
    }
    const fullForCompact = compact.length === 0 || this.compactFrames >= FULL_SNAPSHOT_INTERVAL - 1;
    if (!sparse.length && fullForCompact) {
      this.broadcastRoomState(players, impacts);
      return;
    }
    const state = this.roomState(players, undefined, impacts);
    if (sparse.length && !this.sendSparseTick(sparse, state, event, impacts, refreshTimers)) {
      this.broadcastRoomState(players, impacts);
      return;
    }
    if (!fullForCompact) {
      const moves = pickupMoves(previousPickups, state.arenaMods);
      const tick: ServerMessage = {
        type: "room_tick",
        matchElapsedMs: state.matchElapsedMs,
        matchTick: state.matchTick,
        wallInset: state.wallInset,
        players: state.players.map(
          ({ name: _name, ready: _ready, skin: _skin, crowns: _crowns, ...player }) => player,
        ),
        enemies: state.enemies,
        ...(moves?.length && { m: moves }),
        impacts,
      };
      this.sendToConnections(compact, JSON.stringify(tick));
      this.compactFrames++;
    } else {
      legacy.push(...compact);
      this.compactFrames = 0;
    }
    if (legacy.length) this.sendToConnections(legacy, JSON.stringify(state));
  }

  private sendSparseTick(
    sparse: Connection<PlayerState>[],
    state: RoomState,
    event: boolean,
    impacts: readonly EnemyImpact[] | undefined,
    refreshTimers: boolean,
  ): boolean {
    const delta = !event && !impacts && this.deltaBase && createRoomDelta(this.deltaBase, state);
    if (!delta) return false;
    if (
      delta.p ||
      delta.e ||
      delta.m ||
      delta.s ||
      delta.ps ||
      delta.es ||
      delta.w !== undefined ||
      refreshTimers
    ) {
      this.sendToConnections(sparse, JSON.stringify(delta));
      this.deltaBase = state;
    }
    return true;
  }

  private sendToConnections(connections: Connection<PlayerState>[], message: string) {
    for (const connection of connections) {
      try {
        connection.send(message);
      } catch {
        connection.close(1011, "Unexpected error");
      }
    }
  }

  onConnect(connection: Connection<PlayerState>, context?: ConnectionContext) {
    const health = this.game ? 0 : PLAYER_DEFAULT_HEALTH;
    const params = context && new URL(context.request.url).searchParams;
    const compactSnapshots = params?.get(SNAPSHOT_VERSION_PARAM) === COMPACT_SNAPSHOT_VERSION;
    const deltaSnapshots = params?.get(SNAPSHOT_VERSION_PARAM) === DELTA_SNAPSHOT_VERSION;
    const matchFeed = params?.get(MATCH_FEED_PARAM) === MATCH_FEED_VERSION;
    connection.setState({
      ...(compactSnapshots ? { compactSnapshots } : {}),
      ...(deltaSnapshots ? { deltaSnapshots } : {}),
      ...(matchFeed ? { matchFeed } : {}),
      name: uniqueNamesGenerator({ dictionaries: [adjectives, animals], separator: "-" }),
      skin: PLAYER_SKINS[Math.floor(Math.random() * PLAYER_SKINS.length)],
      ready: false,
      ...(this.gameMode !== DEFAULT_GAME_MODE && { gameMode: this.gameMode }),
      ...(this.freePlaySettings && { freePlay: this.freePlaySettings }),
      isCursed: false,
      position: null,
      velocity: PLAYER_SPEED,
      health,
    });
    this.broadcastRoomState();
    if (matchFeed && this.matchFeed.length > 0) {
      this.sendToConnections(
        [connection],
        JSON.stringify({ type: "match_feed", entries: this.matchFeed } satisfies ServerMessage),
      );
    }
  }

  onClose(connection: Connection<PlayerState>) {
    if (!connection.state) return;
    if (this.arenaReadyTimer !== null && this.game?.activePlayers.has(connection.id)) {
      this.cancelStart("Match start cancelled because a player disconnected.", connection.id);
      return;
    }
    this.inputs.delete(connection.id);
    this.removeMatchPlayer(connection.id, connection.state.name, "disconnect");
    const players = this.getPlayers(connection.id);
    if (players.length === 0) {
      this.stopLoop();
      this.gameMode = DEFAULT_GAME_MODE;
      this.freePlaySettings = undefined;
    } else if (this.roundOutcome()) {
      this.finishRound(connection.id);
      return;
    }
    this.broadcastRoomState(players);
  }

  onMessage(connection: Connection<PlayerState>, message: string | ArrayBuffer) {
    if (!connection.state) {
      connection.close(1011, "Player state unavailable.");
      return;
    }
    if (typeof message !== "string") return;

    let raw: unknown;
    try {
      raw = JSON.parse(message);
    } catch {
      return;
    }

    const parsed = ClientMessageSchema.safeParse(raw);
    if (!parsed.success) {
      const reply: ServerMessage = { type: "error", message: "Invalid room message." };
      connection.send(JSON.stringify(reply));
      return;
    }

    this.handleClientMessage(connection, parsed.data);
  }

  private handleClientMessage(connection: Connection<PlayerState>, message: ClientMessage) {
    switch (message.type) {
      case "ping":
        this.handlePing(connection);
        return;
      case "resync": {
        const state = this.deltaBase ?? this.roomState(this.getPlayers());
        connection.send(JSON.stringify({ ...state, impacts: undefined, collections: undefined }));
        return;
      }
      case "arena_ready":
        if (
          message.startId === this.arenaStartId &&
          this.pendingArena.delete(connection.id) &&
          this.pendingArena.size === 0
        ) {
          this.beginMatch(true);
        }
        return;
      case "move":
        this.handleMove(connection, message);
        return;
      case "escape_snare":
        this.handleEscapeSnare(connection, message);
        return;
      case "leave_game":
        this.handleLeaveGame(connection);
        return;
      case "start":
        this.handleStart(connection);
        return;
      case "set_game_mode":
      case "set_free_play":
        this.handleGameSettings(connection, message);
        return;
      case "set_name":
      case "set_skin":
      case "toggle_ready":
        this.handlePlayerSettings(connection, message);
        return;
    }
  }

  private handleGameSettings(
    connection: Connection<PlayerState>,
    message: Extract<ClientMessage, { type: "set_game_mode" | "set_free_play" }>,
  ) {
    if (this.game) {
      const reply: ServerMessage = {
        type: "error",
        message: "Game mode cannot be changed after the room starts.",
      };
      connection.send(JSON.stringify(reply));
      return;
    }
    const change =
      message.type === "set_game_mode"
        ? { gameMode: message.gameMode }
        : { freePlay: message.settings };
    if (change.gameMode) this.gameMode = change.gameMode;
    if (change.freePlay) this.freePlaySettings = change.freePlay;
    for (const player of this.getConnections<PlayerState>()) {
      if (player.state) player.setState({ ...player.state, ...change });
    }
    this.broadcastRoomState();
  }

  private handlePing(connection: Connection<PlayerState>) {
    let connections = 0;
    for (const player of this.getConnections<PlayerState>()) {
      if (player.state) connections++;
    }
    const reply: ServerMessage = { type: "pong", connections };
    connection.send(JSON.stringify(reply));
  }

  private handleMove(
    connection: Connection<PlayerState>,
    message: Extract<ClientMessage, { type: "move" }>,
  ) {
    // Input already in flight can arrive after the match ends.
    if (!this.game || this.matchStartedAt === null) return;
    if (!this.game.activePlayers.has(connection.id)) {
      const reply: ServerMessage = { type: "error", message: "Spectators cannot move." };
      connection.send(JSON.stringify(reply));
      return;
    }
    const { x, y, sprint = false } = message;
    const previous = this.inputs.get(connection.id);
    if (previous?.x !== x || previous.y !== y || previous.sprint !== sprint) {
      this.inputs.set(connection.id, { x, y, sprint });
      this.inputChanged = true;
    }
  }

  private handleEscapeSnare(
    connection: Connection<PlayerState>,
    message: Extract<ClientMessage, { type: "escape_snare" }>,
  ) {
    if (!this.game || this.matchStartedAt === null) return;
    const player = this.game.activePlayers.get(connection.id);
    if (!player) {
      connection.send(JSON.stringify({ type: "error", message: "Spectators cannot escape." }));
      return;
    }
    if (player.ensnared !== message.id) return;
    this.game = {
      ...this.game,
      activePlayers: new Map(this.game.activePlayers).set(connection.id, {
        ...player,
        ensnared: undefined,
      }),
    };
    this.inputChanged = true;
  }

  private handleLeaveGame(connection: Connection<PlayerState>) {
    const player = connection.state;
    if (!this.game || !this.game.activePlayers.has(connection.id) || !player) {
      const reply: ServerMessage = { type: "error", message: "You are not playing a game." };
      connection.send(JSON.stringify(reply));
      return;
    }
    if (this.arenaReadyTimer !== null) {
      this.cancelStart("Match start cancelled by a player.");
      return;
    }
    this.inputs.delete(connection.id);
    this.removeMatchPlayer(connection.id, player.name, "forfeit");
    connection.setState({
      ...player,
      health: 0,
      isCursed: false,
      position: null,
      matchParticipant: false,
      crowns: undefined,
    });
    if (this.roundOutcome()) this.finishRound();
    else this.broadcastRoomState();
  }

  private handleStart(connection: Connection<PlayerState>) {
    if (this.game || !canStartRoom(this.getPlayers())) {
      const reply: ServerMessage = {
        type: "error",
        message: this.game ? "Room has already started." : "All players must be ready.",
      };
      connection.send(JSON.stringify(reply));
      return;
    }
    const players = [...this.getConnections<PlayerState>()].filter(
      (player) => player.state !== null,
    );
    const config = this.restoreLevel(0);
    this.game = createGame(
      players.map((player) => {
        if (!player.state) throw new Error(`Missing player state for ${player.id}`);
        return {
          id: player.id,
          health: player.state.health,
          velocity: player.state.velocity ?? PLAYER_SPEED,
        };
      }),
      Math.random,
      config,
    );
    for (const player of players) {
      if (!player.state) throw new Error(`Missing player state for ${player.id}`);
      player.setState({
        ...player.state,
        matchParticipant: true,
        crowns: CROWN_MODES.has(this.gameMode) ? 0 : undefined,
        levelIndex: 0,
        skin: player.state.skin ?? PLAYER_SKINS[Math.floor(Math.random() * PLAYER_SKINS.length)],
      });
      if (player.state?.deltaSnapshots) this.pendingArena.add(player.id);
    }
    if (this.pendingArena.size) {
      this.arenaStartId++;
      this.arenaReadyTimer = setTimeout(
        () => this.cancelStart("Match start timed out waiting for players to draw the arena."),
        ARENA_READY_TIMEOUT_MS,
      );
      this.broadcastRoomState();
    } else {
      this.beginMatch(false);
    }
  }

  private handlePlayerSettings(
    connection: Connection<PlayerState>,
    message: Extract<ClientMessage, { type: "set_name" | "set_skin" | "toggle_ready" }>,
  ) {
    const player = connection.state;
    if (!player) return;
    if (this.game) {
      const reply: ServerMessage = {
        type: "error",
        message: "Player settings cannot be changed after the room starts.",
      };
      connection.send(JSON.stringify(reply));
      return;
    }
    if (message.type === "set_name") connection.setState({ ...player, name: message.name });
    else if (message.type === "set_skin") connection.setState({ ...player, skin: message.skin });
    else connection.setState({ ...player, ready: !player.ready });
    this.broadcastRoomState();
  }
}
