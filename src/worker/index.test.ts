import { describe, expect, it, vi } from "vitest";

vi.mock("partyserver", () => ({
  Server: class {},
  routePartykitRequest: vi.fn().mockResolvedValue(null),
}));

import app from "./index";

describe("worker", () => {
  it("returns Cloudflare from /api/", async () => {
    const res = await app.request("/api/");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Cloudflare" });
  });
});
