import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { RoomView } from "./RoomView";
import { clockValue, updateLevelClock } from "./levelClock";
import type { RoomState } from "../shared/protocol";

vi.mock("partysocket/react", () => ({
  default: () => ({ id: "player", readyState: 0 }),
}));

afterEach(() => vi.unstubAllGlobals());

describe("title image", () => {
  it("shows the same title image on the home screen and above the lobby room code", () => {
    vi.stubGlobal("window", { location: { pathname: "/", search: "" } });
    const home = renderToStaticMarkup(<App />);
    const lobby = renderToStaticMarkup(<RoomView roomCode="ABCDEF" onLeave={() => {}} />);
    const homeImage = home.match(/<img\b[^>]*>/)?.[0] ?? "";
    const lobbyImage = lobby.match(/<img\b[^>]*>/)?.[0] ?? "";
    expect(homeImage).toContain('src="/assets/cursed-title.png"');
    expect(homeImage).toContain('alt="Cursed! monster chase"');
    expect(lobbyImage).toBe(homeImage);
    expect(lobby.indexOf(lobbyImage)).toBeLessThan(lobby.indexOf("Room Code"));
    const lobbyCard = lobby.match(/<div class="([^"]*)"><img /)?.[1] ?? "";
    expect(lobbyCard).toContain("overflow-hidden");
    expect(lobbyCard).not.toContain("p-8");
    const homeWidth = home.match(/\bmax-w-\w+\b/)?.[0];
    expect(homeWidth).toBeDefined();
    expect(lobbyCard.split(" ")).toContain(homeWidth);
  });

  describe("level clock", () => {
    const player = {
      id: "player",
      name: "Player",
      ready: true,
      isCursed: true,
      size: 24,
      health: 1,
      velocity: 100,
      acceleration: 0,
      magnetism: 0,
      visible: true,
      mods: [],
      respawnVersion: 0,
      stamina: 100,
      exhaustion: 0,
      movementSpeed: 0,
      position: { x: 100, y: 100 },
    };
    const state: RoomState = {
      type: "room_state",
      gameMode: "zombies",
      started: true,
      level: 1,
      levelStartedAtMs: 0,
      matchElapsedMs: 2000,
      levelDuration: 10,
      connections: 1,
      players: [player],
      enemies: [],
      arenaMods: [],
    };

    it("holds the countdown until the pause before a level ends", () => {
      const time = updateLevelClock(
        null,
        { ...state, levelStartedAtMs: 3000, matchElapsedMs: 1000 },
        null,
        "player",
        500,
      );
      expect(time && clockValue(time, 2500)).toBe(state.levelDuration! * 1000);
      expect(time && clockValue(time, 3500)).toBe(state.levelDuration! * 1000 - 1000);
    });

    it("counts down for spectators, clamps at zero, and freezes when the match ends", () => {
      const time = updateLevelClock(null, state, null, "spectator", 100);
      expect(time).not.toBeNull();
      if (!time) throw new Error("Missing level clock");
      expect(clockValue(time, 1600)).toBe(6500);
      expect(clockValue(time, 20_000)).toBe(0);
      const final = { ...state, matchElapsedMs: 10_000 };
      const stopped = updateLevelClock(
        time,
        { ...final, started: false },
        final,
        "spectator",
        9000,
      );
      expect(stopped && clockValue(stopped, 20_000)).toBe(0);
    });

    it("resets for a new level even when the player survives the previous level", () => {
      const next = {
        ...state,
        level: 2,
        levelDuration: undefined,
        levelStartedAtMs: 2000,
        matchElapsedMs: 2100,
      };
      const time = updateLevelClock(null, next, state, "player", 500);
      expect(time).toEqual({ elapsedMs: 100, receivedAt: 500 });
      expect(time && clockValue(time, 1500)).toBe(1100);
      const dead = { ...next, matchElapsedMs: 3000, players: [{ ...player, health: 0 }] };
      expect(updateLevelClock(time, dead, next, "player", 1400)).toEqual({
        elapsedMs: 1000,
        receivedAt: null,
      });
    });
  });
});
