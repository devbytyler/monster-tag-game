import { Server, type Connection } from "partyserver";
import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";
import { TICK_RATE, TICK_SECONDS, type Position } from "../shared/arena";
import {
  movePlayer,
  clampPlayerPosition,
  PLAYER_DEFAULT_LIVES,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  randomPlayerPosition,
  type MovementInput,
} from "../shared/player";
import { advanceCurse, type CurseState } from "../shared/curse";
import {
  advanceEnemies,
  ENEMY_RADIUS,
  ENEMY_SPAWN,
  ENEMY_SPEED,
  type Enemy,
} from "../shared/enemy";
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

function spawnPosition(): Position {
  let position = randomPlayerPosition(Math.random);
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

export class GameRoom extends Server<Env> {
  static options = { hibernate: true };

  private started = false;
  private activePlayers = new Map<string, { position: Position; velocity: number }>();
  private lives = new Map<string, number>();
  private resetVersion = 0;
  private enemies: Enemy[] = [];
  private inputs = new Map<string, MovementInput>();
  private curse: CurseState = { cursedPlayerId: null, immunity: new Map() };
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private inputChanged = false;
  private multiplayer = false;

  onStart() {
    // Positions exist only after starting and survive hibernation on each socket.
    const players = this.getPlayers();
    const participants = [...this.getConnections<PlayerState>()].filter(
      (connection) => connection.state?.position != null,
    );
    this.started = participants.length > 0;
    if (this.started) {
      this.multiplayer = participants.length > 1;
      this.enemies = [{ id: "enemy-1", velocity: ENEMY_SPEED, position: { ...ENEMY_SPAWN } }];
      for (const player of players) {
        this.lives.set(player.id, player.lives);
        if (player.lives > 0 && player.position)
          this.activePlayers.set(player.id, {
            position: player.position,
            velocity: player.velocity,
          });
      }
      const survivors = players.filter((player) => player.lives > 0);
      this.curse = {
        cursedPlayerId:
          survivors.find((player) => player.isCursed)?.id ??
          survivors[Math.floor(Math.random() * survivors.length)]?.id ??
          null,
        immunity: new Map(),
      };
      if (survivors.length > 0) this.startLoop();
      else this.finishGame();
    }
  }

  private startLoop() {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => {
      let changed = this.inputChanged;
      this.inputChanged = false;
      for (const [id, player] of this.activePlayers) {
        const input = this.inputs.get(id);
        if (!input) continue;
        const next = movePlayer(player.position, input, player.velocity, TICK_SECONDS);
        if (next.x !== player.position.x || next.y !== player.position.y) {
          this.activePlayers.set(id, { ...player, position: next });
          changed = true;
        }
      }
      const enemyResult = advanceEnemies(
        this.enemies,
        [...this.activePlayers].map(([id, player]) => ({ id, position: player.position })),
        this.curse.cursedPlayerId,
        TICK_SECONDS,
      );
      if (
        enemyResult.enemies.some(
          (enemy, index) =>
            enemy.position.x !== this.enemies[index].position.x ||
            enemy.position.y !== this.enemies[index].position.y,
        )
      )
        changed = true;
      this.enemies = enemyResult.enemies;
      let resetPositions = false;
      let cursedEliminated = false;
      for (const id of enemyResult.hitIds) {
        const remaining = this.lives.get(id);
        if (remaining === undefined || remaining <= 0) {
          throw new Error(`Missing active lives for ${id}`);
        }
        this.lives.set(id, remaining - 1);
        if (remaining === 1) {
          this.activePlayers.delete(id);
          this.inputs.delete(id);
          if (id === this.curse.cursedPlayerId) cursedEliminated = true;
        } else {
          resetPositions = true;
        }
        changed = true;
      }
      if (resetPositions) {
        for (const [id, player] of this.activePlayers) {
          this.activePlayers.set(id, { ...player, position: spawnPosition() });
        }
        this.enemies = this.enemies.map((enemy) => ({
          ...enemy,
          position: { ...ENEMY_SPAWN },
        }));
        this.resetVersion++;
      }
      if (cursedEliminated) {
        const survivors = [...this.activePlayers.keys()];
        this.curse = {
          cursedPlayerId: survivors.length
            ? survivors[Math.floor(Math.random() * survivors.length)]
            : null,
          immunity: new Map(),
        };
      }
      const curse = advanceCurse(
        this.curse,
        [...this.activePlayers].map(([id, player]) => ({ id, position: player.position })),
        TICK_SECONDS,
      );
      if (curse.cursedPlayerId !== this.curse.cursedPlayerId) changed = true;
      this.curse = curse;
      if (this.isGameOver()) this.finishGame();
      else if (changed) this.broadcastRoomState();
    }, 1000 / TICK_RATE);
  }

  private haltLoop() {
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.tickTimer = null;
  }

  private isGameOver() {
    return this.activePlayers.size === 0 || (this.multiplayer && this.activePlayers.size === 1);
  }

  private finishGame(excludeId?: string) {
    const winnerId = this.multiplayer ? this.activePlayers.keys().next().value : undefined;
    const winner =
      this.getPlayers(excludeId).find((player) => player.id === winnerId)?.name ?? null;
    this.broadcastRoomState(this.getPlayers(excludeId));
    this.broadcast(JSON.stringify({ type: "game_over", winner } satisfies ServerMessage));
    this.started = false;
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
    this.haltLoop();
    this.activePlayers.clear();
    this.lives.clear();
    this.resetVersion = 0;
    this.enemies = [];
    this.inputs.clear();
    this.curse = { cursedPlayerId: null, immunity: new Map() };
    this.inputChanged = false;
    this.multiplayer = false;
  }

  private getPlayers(excludeId?: string) {
    return [...this.getConnections<PlayerState>()]
      .filter((connection) => connection.id !== excludeId && connection.state !== null)
      .map((connection) => {
        if (!connection.state) throw new Error(`Missing player state for ${connection.id}`);
        const lives = this.lives.get(connection.id) ?? connection.state.lives;
        return {
          id: connection.id,
          name: connection.state.name,
          ready: connection.state.ready,
          isCursed: this.started
            ? connection.id === this.curse.cursedPlayerId
            : connection.state.isCursed,
          lives,
          velocity:
            this.activePlayers.get(connection.id)?.velocity ??
            connection.state.velocity ??
            PLAYER_SPEED,
          position:
            lives === 0
              ? null
              : (this.activePlayers.get(connection.id)?.position ?? connection.state.position),
        };
      });
  }

  private broadcastRoomState(players = this.getPlayers()) {
    const msg: ServerMessage = {
      type: "room_state",
      started: this.started,
      resetVersion: this.resetVersion,
      connections: players.length,
      enemies: this.enemies,
      players,
    };
    this.broadcast(JSON.stringify(msg));
  }

  onConnect(connection: Connection<PlayerState>) {
    const lives = this.started ? 0 : PLAYER_DEFAULT_LIVES;
    connection.setState({
      name: uniqueNamesGenerator({ dictionaries: [adjectives, animals], separator: "-" }),
      ready: false,
      isCursed: false,
      position: null,
      velocity: PLAYER_SPEED,
      lives,
    });
    if (this.started) this.lives.set(connection.id, lives);
    this.broadcastRoomState();
  }

  onClose(connection: Connection<PlayerState>) {
    if (!connection.state) return;
    this.activePlayers.delete(connection.id);
    this.inputs.delete(connection.id);
    this.lives.delete(connection.id);
    const players = this.getPlayers(connection.id);
    if (players.length === 0) {
      this.started = false;
      this.stopLoop();
    } else {
      const immunity = new Map(this.curse.immunity);
      immunity.delete(connection.id);
      const survivors = players.filter((player) => player.lives > 0);
      this.curse = {
        cursedPlayerId:
          this.curse.cursedPlayerId === connection.id
            ? (survivors[Math.floor(Math.random() * survivors.length)]?.id ?? null)
            : this.curse.cursedPlayerId,
        immunity,
      };
      if (this.started && this.isGameOver()) {
        this.finishGame(connection.id);
        return;
      }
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
      if (!this.started || !this.activePlayers.has(connection.id)) {
        const reply: ServerMessage = {
          type: "error",
          message:
            this.lives.get(connection.id) === 0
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
      if (!this.started || !this.activePlayers.has(connection.id)) {
        const reply: ServerMessage = { type: "error", message: "You are not playing a game." };
        connection.send(JSON.stringify(reply));
        return;
      }
      this.activePlayers.delete(connection.id);
      this.inputs.delete(connection.id);
      this.lives.set(connection.id, 0);
      connection.setState({ ...connection.state, lives: 0 });
      const immunity = new Map(this.curse.immunity);
      immunity.delete(connection.id);
      const survivors = [...this.activePlayers.keys()];
      this.curse = {
        cursedPlayerId:
          this.curse.cursedPlayerId === connection.id
            ? (survivors[Math.floor(Math.random() * survivors.length)] ?? null)
            : this.curse.cursedPlayerId,
        immunity,
      };
      if (this.isGameOver()) this.finishGame();
      else this.broadcastRoomState();
    } else {
      if (this.started && parsed.data.type !== "start") {
        const reply: ServerMessage = {
          type: "error",
          message: "Player settings cannot be changed after the room starts.",
        };
        connection.send(JSON.stringify(reply));
        return;
      }
      if (parsed.data.type === "start") {
        if (this.started || !canStartRoom(this.getPlayers())) {
          const reply: ServerMessage = {
            type: "error",
            message: this.started ? "Room has already started." : "All players must be ready.",
          };
          connection.send(JSON.stringify(reply));
          return;
        }
        const players = [...this.getConnections<PlayerState>()].filter(
          (player) => player.state !== null,
        );
        const cursedId = players[Math.floor(Math.random() * players.length)].id;
        for (const player of players) {
          if (player.state) {
            const position = spawnPosition();
            player.setState({ ...player.state, isCursed: player.id === cursedId, position });
            this.lives.set(player.id, player.state.lives);
            this.activePlayers.set(player.id, {
              position,
              velocity: player.state.velocity ?? PLAYER_SPEED,
            });
          }
        }
        this.started = true;
        this.multiplayer = players.length > 1;
        this.enemies = [{ id: "enemy-1", velocity: ENEMY_SPEED, position: { ...ENEMY_SPAWN } }];
        this.curse = { cursedPlayerId: cursedId, immunity: new Map() };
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
