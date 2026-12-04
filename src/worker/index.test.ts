import { describe, expect, it } from "vitest";
import app from "./index";

describe("worker", () => {
  it("returns Cloudflare from /api/", async () => {
    const res = await app.request("/api/");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Cloudflare" });
  });
});
