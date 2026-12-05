import { Server, type Connection, type ConnectionContext } from "partyserver";
import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";
import { TICK_RATE, TICK_SECONDS, type Position } from "../shared/arena";
import {
  PLAYER_ACCELERATION,
  PLAYER_DEFAULT_HEALTH,
  PLAYER_SPEED,
  type MovementInput,
} from "../shared/player";
import {
  advanceGame,
  createGame,
  gameOutcome,
  removeGamePlayer,
  restoreGame,
  type GameState,
} from "../shared/game";
import {
  COMPACT_SNAPSHOT_VERSION,
  ClientMessageSchema,
  SNAPSHOT_VERSION_PARAM,
  canStartRoom,
  type RoomState,
  type ServerMessage,
} from "../shared/protocol";

const FULL_SNAPSHOT_INTERVAL = TICK_RATE;

type PlayerState = {
  compactSnapshots?: boolean;
  name: string;
  ready: boolean;
  isCursed: boolean;
  position: Position | null;
  // Older hibernated connections may not have a velocity yet.
  velocity?: number;
  health: number;
};

export class GameRoom extends Server<Env> {
  static options = { hibernate: true };

  private game: GameState | null = null;
  private inputs = new Map<string, MovementInput>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private inputChanged = false;
  private compactFrames = FULL_SNAPSHOT_INTERVAL - 1;

  onStart() {
    // Positions exist only after starting and survive hibernation on each socket.
    const players = this.getPlayers();
    const participants = [...this.getConnections<PlayerState>()].filter(
      (connection) => connection.state?.position != null,
    );
    if (participants.length > 0) {
      this.game = restoreGame(players, participants.length > 1, Math.random);
      if (this.game.activePlayers.size > 0) this.startLoop();
      else this.finishGame();
    }
  }

  private startLoop() {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => {
      if (!this.game) throw new Error("Game loop running without a game.");
      const pickupCount = this.game.arenaMods.length;
      const result = advanceGame(this.game, this.inputs, TICK_SECONDS, Math.random);
      this.game = result.state;
      for (const id of result.eliminatedIds) this.inputs.delete(id);
      const changed = this.inputChanged || result.changed;
      this.inputChanged = false;
      if (gameOutcome(this.game)) this.finishGame();
      else if (changed) {
        if (
          this.game.arenaMods.length !== pickupCount ||
          this.compactFrames >= FULL_SNAPSHOT_INTERVAL - 1
        ) {
          this.broadcastRoomState();
        } else {
          this.broadcastGameTick();
        }
      }
    }, 1000 / TICK_RATE);
  }

  private finishGame(excludeId?: string) {
    if (!this.game) throw new Error("Cannot finish a game that has not started.");
    const outcome = gameOutcome(this.game);
    if (!outcome) throw new Error("Cannot finish a game that is still in progress.");
    const players = this.getPlayers(excludeId);
    const winner = players.find((player) => player.id === outcome.winnerId)?.name ?? null;
    this.broadcastRoomState(players);
    this.broadcast(JSON.stringify({ type: "game_over", winner } satisfies ServerMessage));
    this.stopLoop();
    for (const connection of this.getConnections<PlayerState>()) {
      if (connection.id === excludeId || !connection.state) continue;
      connection.setState({
        ...connection.state,
        ready: false,
        isCursed: false,
        position: null,
        health: PLAYER_DEFAULT_HEALTH,
      });
    }
    this.broadcastRoomState(this.getPlayers(excludeId));
  }

  private stopLoop() {
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.game = null;
    this.inputs.clear();
    this.inputChanged = false;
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
    const health = this.game?.health.get(id) ?? state.health;
    const active = this.game?.activePlayers.get(id);
    return {
      id,
      name: state.name,
      ready: state.ready,
      isCursed: this.game ? id === this.game.curse.cursedPlayerId : state.isCursed,
      health,
      velocity: active?.velocity ?? state.velocity ?? PLAYER_SPEED,
      acceleration: active?.acceleration ?? PLAYER_ACCELERATION,
      mods: active ? [...active.mods] : [],
      respawnVersion: active?.respawnVersion ?? 0,
      position: health === 0 ? null : (active?.position ?? state.position),
    };
  }

  private getEnemies(): RoomState["enemies"] {
    return this.game?.enemies.map((enemy) => ({ ...enemy, mods: [...enemy.mods] })) ?? [];
  }

  private roomState(players: RoomState["players"], enemies = this.getEnemies()): RoomState {
    return {
      type: "room_state",
      started: this.game !== null,
      connections: players.length,
      arenaMods: this.game ? [...this.game.arenaMods] : [],
      enemies,
      players,
    };
  }

  private broadcastRoomState(players = this.getPlayers()) {
    this.compactFrames = 0;
    this.broadcast(JSON.stringify(this.roomState(players)));
  }

  private broadcastGameTick() {
    const players: RoomState["players"] = [];
    const compact: Connection<PlayerState>[] = [];
    const legacy: Connection<PlayerState>[] = [];
    for (const connection of this.getConnections<PlayerState>()) {
      const state = connection.state;
      if (state) players.push(this.projectPlayer(connection.id, state));
      (state?.compactSnapshots ? compact : legacy).push(connection);
    }
    if (compact.length === 0) {
      this.broadcastRoomState(players);
      return;
    }
    const enemies = this.getEnemies();
    const tick: ServerMessage = {
      type: "room_tick",
      players: players.map(({ name: _name, ready: _ready, ...player }) => player),
      enemies,
    };
    if (legacy.length > 0)
      this.sendSnapshot(legacy, JSON.stringify(this.roomState(players, enemies)));
    this.sendSnapshot(compact, JSON.stringify(tick));
    this.compactFrames++;
  }

  private sendSnapshot(connections: Connection<PlayerState>[], message: string) {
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
    const compactSnapshots =
      context !== undefined &&
      new URL(context.request.url).searchParams.get(SNAPSHOT_VERSION_PARAM) ===
        COMPACT_SNAPSHOT_VERSION;
    connection.setState({
      ...(compactSnapshots ? { compactSnapshots } : {}),
      name: uniqueNamesGenerator({ dictionaries: [adjectives, animals], separator: "-" }),
      ready: false,
      isCursed: false,
      position: null,
      velocity: PLAYER_SPEED,
      health,
    });
    this.broadcastRoomState();
  }

  onClose(connection: Connection<PlayerState>) {
    if (!connection.state) return;
    this.inputs.delete(connection.id);
    if (this.game)
      this.game = removeGamePlayer(this.game, connection.id, "disconnect", Math.random);
    const players = this.getPlayers(connection.id);
    if (players.length === 0) {
      this.stopLoop();
    } else if (this.game && gameOutcome(this.game)) {
      this.finishGame(connection.id);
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

    if (parsed.data.type === "ping") {
      let connections = 0;
      for (const player of this.getConnections<PlayerState>()) {
        if (player.state) connections++;
      }
      const reply: ServerMessage = { type: "pong", connections };
      connection.send(JSON.stringify(reply));
    } else if (parsed.data.type === "move") {
      if (!this.game || !this.game.activePlayers.has(connection.id)) {
        const reply: ServerMessage = {
          type: "error",
          message:
            this.game && (this.game.health.get(connection.id) ?? connection.state.health) === 0
              ? "Spectators cannot move."
              : "The game has not started.",
        };
        connection.send(JSON.stringify(reply));
        return;
      }
      const { x, y } = parsed.data;
      const previous = this.inputs.get(connection.id);
      if (previous?.x !== x || previous.y !== y) {
        this.inputs.set(connection.id, { x, y });
        this.inputChanged = true;
      }
    } else if (parsed.data.type === "leave_game") {
      if (!this.game || !this.game.activePlayers.has(connection.id)) {
        const reply: ServerMessage = { type: "error", message: "You are not playing a game." };
        connection.send(JSON.stringify(reply));
        return;
      }
      this.inputs.delete(connection.id);
      this.game = removeGamePlayer(this.game, connection.id, "forfeit", Math.random);
      connection.setState({ ...connection.state, health: 0 });
      if (gameOutcome(this.game)) this.finishGame();
      else this.broadcastRoomState();
    } else {
      if (this.game && parsed.data.type !== "start") {
        const reply: ServerMessage = {
          type: "error",
          message: "Player settings cannot be changed after the room starts.",
        };
        connection.send(JSON.stringify(reply));
        return;
      }
      if (parsed.data.type === "start") {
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
        );
        for (const player of players) {
          if (player.state) {
            const active = this.game.activePlayers.get(player.id);
            if (!active) throw new Error(`Missing active player ${player.id}`);
            player.setState({
              ...player.state,
              isCursed: player.id === this.game.curse.cursedPlayerId,
              position: active.position,
            });
          }
        }
        this.startLoop();
      } else if (parsed.data.type === "set_name") {
        connection.setState({ ...connection.state, name: parsed.data.name });
      } else {
        connection.setState({ ...connection.state, ready: !connection.state.ready });
      }
      this.broadcastRoomState();
    }
  }
}
