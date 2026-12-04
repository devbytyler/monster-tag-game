import { Server, type Connection } from "partyserver";
import { adjectives, animals, uniqueNamesGenerator } from "unique-names-generator";
import { ClientMessageSchema, type ServerMessage } from "../shared/protocol";

type PlayerState = { name: string };

export class GameRoom extends Server<Env> {
  private broadcastRoomState(excludeId?: string) {
    const players = [...this.getConnections<PlayerState>()]
      .filter((connection) => connection.id !== excludeId)
      .map((connection) => {
        if (!connection.state) throw new Error(`Missing player state for ${connection.id}`);
        return { id: connection.id, name: connection.state.name };
      });
    const msg: ServerMessage = { type: "room_state", connections: players.length, players };
    this.broadcast(JSON.stringify(msg));
  }

  onConnect(connection: Connection<PlayerState>) {
    connection.setState({
      name: uniqueNamesGenerator({ dictionaries: [adjectives, animals], separator: "-" }),
    });
    this.broadcastRoomState();
  }

  onClose(connection: Connection) {
    this.broadcastRoomState(connection.id);
  }

  onMessage(connection: Connection, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;

    let raw: unknown;
    try {
      raw = JSON.parse(message);
    } catch {
      return;
    }

    const parsed = ClientMessageSchema.safeParse(raw);
    if (!parsed.success) return;

    if (parsed.data.type === "ping") {
      const connections = [...this.getConnections()].length;
      const reply: ServerMessage = { type: "pong", connections };
      connection.send(JSON.stringify(reply));
    }
  }
}
