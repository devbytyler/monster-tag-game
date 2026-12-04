import { Server, type Connection } from "partyserver";
import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";
import { randomPlayerPosition, type PlayerPosition } from "../shared/arena";
import {
  canStartRoom,
  ClientMessageSchema,
  ROOM_STARTED_CLOSE_CODE,
  ROOM_STARTED_MESSAGE,
  type ServerMessage,
} from "../shared/protocol";

type PlayerState = { name: string; ready: boolean; position: PlayerPosition | null };

export class GameRoom extends Server<Env> {
  static options = { hibernate: true };

  private started = false;

  onStart() {
    // Positions exist only after starting and survive hibernation on each socket.
    this.started = this.getPlayers().some((player) => player.position !== null);
  }

  private getPlayers(excludeId?: string) {
    return [...this.getConnections<PlayerState>()]
      .filter((connection) => connection.id !== excludeId && connection.state !== null)
      .map((connection) => {
        if (!connection.state) throw new Error(`Missing player state for ${connection.id}`);
        return { id: connection.id, ...connection.state };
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
      position: null,
    });
    this.broadcastRoomState();
  }

  onClose(connection: Connection) {
    if (!connection.state) return;
    const players = this.getPlayers(connection.id);
    if (players.length === 0) this.started = false;
    this.broadcastRoomState(players);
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
        for (const player of this.getConnections<PlayerState>()) {
          if (player.state) {
            player.setState({ ...player.state, position: randomPlayerPosition(Math.random) });
          }
        }
        this.started = true;
      } else if (parsed.data.type === "set_name") {
        connection.setState({ ...connection.state, name: parsed.data.name });
      } else {
        connection.setState({ ...connection.state, ready: !connection.state.ready });
      }
      this.broadcastRoomState();
    }
  }
}
