import { Hono } from "hono";
import { routePartykitRequest } from "partyserver";
export { GameRoom } from "./room";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/", (c) => c.json({ name: "Cloudflare" }));

app.all("/parties/*", async (c) => {
  const response = await routePartykitRequest(c.req.raw, c.env);
  return response ?? c.notFound();
});

export default app;
