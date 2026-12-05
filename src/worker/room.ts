import { Server, type Connection } from "partyserver";
import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";
import { TICK_RATE, TICK_SECONDS, type Position } from "../shared/arena";
import { PLAYER_DEFAULT_LIVES, PLAYER_SPEED, type MovementInput } from "../shared/player";
import { modifiedVelocity } from "../shared/mod";
import {
  advanceGame,
  createGame,
  gameOutcome,
  removeGamePlayer,
  restoreGame,
  type GameState,
} from "../shared/game";
import { canStartRoom, ClientMessageSchema, type ServerMessage } from "../shared/protocol";

type PlayerState = {
  name: string;
  ready: boolean;
  isCursed: boolean;
  position: Position | null;
  // Older hibernated connections may not have a velocity yet.
  velocity?: number;
  lives: number;
};

export class GameRoom extends Server<Env> {
  static options = { hibernate: true };

  private game: GameState | null = null;
  private inputs = new Map<string, MovementInput>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private inputChanged = false;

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
      const result = advanceGame(this.game, this.inputs, TICK_SECONDS, Math.random);
      this.game = result.state;
      for (const id of result.eliminatedIds) this.inputs.delete(id);
      const changed = this.inputChanged || result.changed;
      this.inputChanged = false;
      if (gameOutcome(this.game)) this.finishGame();
      else if (changed) this.broadcastRoomState();
    }, 1000 / TICK_RATE);
  }

  private finishGame(excludeId?: string) {
    if (!this.game) throw new Error("Cannot finish a game that has not started.");
    const outcome = gameOutcome(this.game);
    if (!outcome) throw new Error("Cannot finish a game that is still in progress.");
    const winner =
      this.getPlayers(excludeId).find((player) => player.id === outcome.winnerId)?.name ?? null;
    this.broadcastRoomState(this.getPlayers(excludeId));
    this.broadcast(JSON.stringify({ type: "game_over", winner } satisfies ServerMessage));
    this.stopLoop();
    for (const connection of this.getConnections<PlayerState>()) {
      if (connection.id === excludeId || !connection.state) continue;
      connection.setState({
        ...connection.state,
        ready: false,
        isCursed: false,
        position: null,
        lives: PLAYER_DEFAULT_LIVES,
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

  private getPlayers(excludeId?: string) {
    return [...this.getConnections<PlayerState>()]
      .filter((connection) => connection.id !== excludeId && connection.state !== null)
      .map((connection) => {
        if (!connection.state) throw new Error(`Missing player state for ${connection.id}`);
        const lives = this.game?.lives.get(connection.id) ?? connection.state.lives;
        const active = this.game?.activePlayers.get(connection.id);
        return {
          id: connection.id,
          name: connection.state.name,
          ready: connection.state.ready,
          isCursed: this.game
            ? connection.id === this.game.curse.cursedPlayerId
            : connection.state.isCursed,
          lives,
          velocity: modifiedVelocity(
            active?.velocity ?? connection.state.velocity ?? PLAYER_SPEED,
            active?.mods ?? [],
          ),
          mods: active ? [...active.mods] : [],
          position:
            lives === 0
              ? null
              : (this.game?.activePlayers.get(connection.id)?.position ??
                connection.state.position),
        };
      });
  }

  private broadcastRoomState(players = this.getPlayers()) {
    const msg: ServerMessage = {
      type: "room_state",
      started: this.game !== null,
      resetVersion: this.game?.resetVersion ?? 0,
      connections: players.length,
      arenaMods: this.game ? [...this.game.arenaMods] : [],
      enemies: this.game
        ? this.game.enemies.map((enemy) => ({
            ...enemy,
            velocity: modifiedVelocity(enemy.velocity, enemy.mods),
            mods: [...enemy.mods],
          }))
        : [],
      players,
    };
    this.broadcast(JSON.stringify(msg));
  }

  onConnect(connection: Connection<PlayerState>) {
    const lives = this.game ? 0 : PLAYER_DEFAULT_LIVES;
    connection.setState({
      name: uniqueNamesGenerator({ dictionaries: [adjectives, animals], separator: "-" }),
      ready: false,
      isCursed: false,
      position: null,
      velocity: PLAYER_SPEED,
      lives,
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
    this.broadcastRoomState(this.getPlayers(connection.id));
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
      const connections = this.getPlayers().length;
      const reply: ServerMessage = { type: "pong", connections };
      connection.send(JSON.stringify(reply));
    } else if (parsed.data.type === "move") {
      if (!this.game || !this.game.activePlayers.has(connection.id)) {
        const reply: ServerMessage = {
          type: "error",
          message:
            this.game && (this.game.lives.get(connection.id) ?? connection.state.lives) === 0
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
      connection.setState({ ...connection.state, lives: 0 });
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
              lives: player.state.lives,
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
