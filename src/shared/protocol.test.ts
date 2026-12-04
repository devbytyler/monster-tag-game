import { describe, expect, it } from "vitest";
import { ClientMessageSchema, ServerMessageSchema } from "./protocol";

describe("protocol schemas", () => {
  it("parses valid client ping message", () => {
    expect(ClientMessageSchema.parse({ type: "ping" })).toEqual({ type: "ping" });
  });

  it("rejects unknown client message types", () => {
    expect(ClientMessageSchema.safeParse({ type: "unknown" }).success).toBe(false);
  });

  it("parses valid server pong message", () => {
    expect(ServerMessageSchema.parse({ type: "pong", connections: 2 })).toEqual({
      type: "pong",
      connections: 2,
    });
  });
});
