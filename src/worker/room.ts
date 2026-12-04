import { Server, type Connection } from "partyserver";
import { ClientMessageSchema, type ServerMessage } from "../shared/protocol";

export class GameRoom extends Server<Env> {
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
