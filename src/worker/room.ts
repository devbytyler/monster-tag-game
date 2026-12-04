import { Server, type Connection } from "partyserver";
import { ClientMessageSchema, type ServerMessage } from "../shared/protocol";

export class GameRoom extends Server<Env> {
  private broadcastRoomState() {
    const connections = [...this.getConnections()].length;
    const msg: ServerMessage = { type: "room_state", connections };
    this.broadcast(JSON.stringify(msg));
  }

  onConnect() {
    this.broadcastRoomState();
  }

  onClose() {
    this.broadcastRoomState();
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
