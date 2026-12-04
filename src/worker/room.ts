import { Server, type Connection } from "partyserver";
import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";
import {
  movePlayer,
  randomPlayerPosition,
  TICK_RATE,
  TICK_SECONDS,
  type MovementInput,
  type PlayerPosition,
} from "../shared/arena";
import { advanceCurse, type CurseState } from "../shared/curse";
import {
  canStartRoom,
  ClientMessageSchema,
  ROOM_STARTED_CLOSE_CODE,
  ROOM_STARTED_MESSAGE,
  type ServerMessage,
} from "../shared/protocol";

type PlayerState = {
  name: string;
  ready: boolean;
  isCursed: boolean;
  position: PlayerPosition | null;
};

export class GameRoom extends Server<Env> {
  static options = { hibernate: true };

  private started = false;
  private positions = new Map<string, PlayerPosition>();
  private inputs = new Map<string, MovementInput>();
  private curse: CurseState = { cursedPlayerId: null, immunity: new Map() };
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private inputChanged = false;

  onStart() {
    // Positions exist only after starting and survive hibernation on each socket.
    const players = this.getPlayers();
    this.started = players.some((player) => player.position !== null);
    if (this.started) {
      for (const player of players) {
        if (player.position) this.positions.set(player.id, player.position);
      }
      this.curse = {
        cursedPlayerId:
          players.find((player) => player.isCursed)?.id ??
          players[Math.floor(Math.random() * players.length)].id,
        immunity: new Map(),
      };
      this.startLoop();
    }
  }

  private startLoop() {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => {
      let changed = this.inputChanged;
      this.inputChanged = false;
      for (const [id, position] of this.positions) {
        const input = this.inputs.get(id);
        if (!input) continue;
        const next = movePlayer(position, input, TICK_SECONDS);
        if (next.x !== position.x || next.y !== position.y) {
          this.positions.set(id, next);
          changed = true;
        }
      }
      const curse = advanceCurse(
        this.curse,
        [...this.positions].map(([id, position]) => ({ id, position })),
        TICK_SECONDS,
      );
      if (curse.cursedPlayerId !== this.curse.cursedPlayerId) changed = true;
      this.curse = curse;
      if (changed) this.broadcastRoomState();
    }, 1000 / TICK_RATE);
  }

  private stopLoop() {
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.positions.clear();
    this.inputs.clear();
    this.curse = { cursedPlayerId: null, immunity: new Map() };
    this.inputChanged = false;
  }

  private getPlayers(excludeId?: string) {
    return [...this.getConnections<PlayerState>()]
      .filter((connection) => connection.id !== excludeId && connection.state !== null)
      .map((connection) => {
        if (!connection.state) throw new Error(`Missing player state for ${connection.id}`);
        return {
          id: connection.id,
          ...connection.state,
          isCursed: this.started
            ? connection.id === this.curse.cursedPlayerId
            : connection.state.isCursed,
          position: this.positions.get(connection.id) ?? connection.state.position,
        };
      });
  }

  private broadcastRoomState(players = this.getPlayers()) {
    const msg: ServerMessage = {
      type: "room_state",
      started: this.started,
      connections: players.length,
      players,
    };
    this.broadcast(JSON.stringify(msg));
  }

  onConnect(connection: Connection<PlayerState>) {
    if (this.started) {
      const reply: ServerMessage = { type: "join_rejected", message: ROOM_STARTED_MESSAGE };
      connection.send(JSON.stringify(reply));
      connection.close(ROOM_STARTED_CLOSE_CODE, ROOM_STARTED_MESSAGE);
      return;
    }
    connection.setState({
      name: uniqueNamesGenerator({ dictionaries: [adjectives, animals], separator: "-" }),
      ready: false,
      isCursed: false,
      position: null,
    });
    this.broadcastRoomState();
  }

  onClose(connection: Connection<PlayerState>) {
    if (!connection.state) return;
    this.positions.delete(connection.id);
    this.inputs.delete(connection.id);
    const players = this.getPlayers(connection.id);
    if (players.length === 0) {
      this.started = false;
      this.stopLoop();
    } else {
      const immunity = new Map(this.curse.immunity);
      immunity.delete(connection.id);
      this.curse = {
        cursedPlayerId:
          this.curse.cursedPlayerId === connection.id
            ? players[Math.floor(Math.random() * players.length)].id
            : this.curse.cursedPlayerId,
        immunity,
      };
    }
    this.broadcastRoomState(this.getPlayers(connection.id));
  }

  onMessage(connection: Connection<PlayerState>, message: string | ArrayBuffer) {
    if (!connection.state) {
      connection.close(ROOM_STARTED_CLOSE_CODE, ROOM_STARTED_MESSAGE);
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
      if (!this.started || !this.positions.has(connection.id)) {
        const reply: ServerMessage = { type: "error", message: "The game has not started." };
        connection.send(JSON.stringify(reply));
        return;
      }
      const { x, y } = parsed.data;
      const previous = this.inputs.get(connection.id);
      if (previous?.x !== x || previous.y !== y) {
        this.inputs.set(connection.id, { x, y });
        this.inputChanged = true;
      }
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
            const position = randomPlayerPosition(Math.random);
            player.setState({ ...player.state, isCursed: player.id === cursedId, position });
            this.positions.set(player.id, position);
          }
        }
        this.started = true;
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
