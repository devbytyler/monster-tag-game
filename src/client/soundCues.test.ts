import { describe, expect, it } from "vitest";
import type { RoomState } from "../shared/protocol";
import { feedSound, soundCues } from "./soundCues";

type Player = RoomState["players"][number];

const player = (id: string, changes: Partial<Player> = {}) =>
  ({ id, health: 2, isCursed: false, ...changes }) as Player;

const room = (changes: Partial<RoomState> = {}) =>
  ({
    started: true,
    level: 1,
    matchElapsedMs: 5000,
    levelStartedAtMs: 3000,
    enemies: [],
    players: [player("me"), player("other")],
    ...changes,
  }) as RoomState;

describe("sound cues", () => {
  it("distinguishes what happens to you from what happens to others", () => {
    const hurt = room({
      players: [player("me", { health: 1, isCursed: true }), player("other", { health: 0 })],
    });
    expect(soundCues(room(), hurt, "me")).toEqual(["hurt", "cursed", "eliminated"]);
    const passed = room({ players: [player("me"), player("other", { isCursed: true })] });
    expect(soundCues(room(), passed, "me")).toEqual(["tag"]);
    expect(soundCues(passed, passed, "me")).toEqual([]);
  });

  it("only announces a new level, whatever it reset", () => {
    const next = room({
      level: 2,
      matchElapsedMs: 9000,
      levelStartedAtMs: 12_000,
      players: [player("me", { isCursed: true }), player("other")],
    });
    expect(soundCues(room(), next, "me")).toEqual(["ready"]);
  });

  it("plays the personal result of a round or game", () => {
    const won = { id: 1, type: "round_won", name: "Ada" } as const;
    const over = { id: 2, type: "game_over" as const, winner: "Bo", coWinners: ["Ada"] };
    expect(feedSound([won], "Ada")).toBe("crown");
    expect(feedSound([won], "Bo")).toBe("roundOver");
    expect(feedSound([won, over], "Ada")).toBe("victory");
    expect(feedSound([won, over], "Cy")).toBe("gameOver");
  });
});
