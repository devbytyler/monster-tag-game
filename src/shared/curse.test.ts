import { describe, expect, it } from "vitest";
import { PLAYER_RADIUS } from "./player";
import { advanceCurse, CURSE_IMMUNITY_SECONDS, type CurseState } from "./curse";

describe("curse transfer", () => {
  const first = { size: 24, id: "one", position: { x: 100, y: 100 } };
  const tagDistance = PLAYER_RADIUS * 2 - 5;
  const second = { size: 24, id: "two", position: { x: 100 + tagDistance, y: 100 } };
  const initial: CurseState = { cursedPlayerId: first.id, immunity: new Map() };

  it("uses each player's size when transferring the curse", () => {
    const distant = { ...second, position: { x: 114, y: 100 } };
    expect(advanceCurse(initial, [first, distant], 0).cursedPlayerId).toBe("one");
    expect(advanceCurse(initial, [{ ...first, size: 48 }, distant], 0).cursedPlayerId).toBe("two");
  });

  it("transfers on contact and prevents tagging the previous holder until immunity expires", () => {
    const distant = { ...second, position: { x: second.position.x + 0.01, y: 100 } };
    expect(advanceCurse(initial, [first, distant], 0.1).cursedPlayerId).toBe("one");
    let state = advanceCurse(initial, [first, second], 0.1);
    expect(state.cursedPlayerId).toBe("two");
    expect(state.immunity.get("one")).toBe(CURSE_IMMUNITY_SECONDS);
    state = advanceCurse(state, [first, second], CURSE_IMMUNITY_SECONDS - 0.01);
    expect(state.cursedPlayerId).toBe("two");
    state = advanceCurse(state, [first, second], 0.01);
    expect(state.cursedPlayerId).toBe("one");
    expect(state.immunity.has("one")).toBe(false);
    expect(state.immunity.get("two")).toBe(CURSE_IMMUNITY_SECONDS);
  });

  it("can pass to an eligible third player while previous holders remain immune", () => {
    const third = { size: 24, id: "three", position: { x: 100 + tagDistance * 2, y: 100 } };
    let state = advanceCurse(initial, [first, second, third], 0.1);
    expect(state.cursedPlayerId).toBe("two");
    state = advanceCurse(state, [first, second, third], 0.1);
    expect(state.cursedPlayerId).toBe("three");
    expect(state.immunity.has("one")).toBe(true);
    expect(state.immunity.has("two")).toBe(true);
    expect(advanceCurse(state, [first, second, third], 0.1).cursedPlayerId).toBe("three");
  });

  it("handles a missing cursed player without transferring", () => {
    expect(advanceCurse(initial, [second], 0.1).cursedPlayerId).toBe("one");
  });
});
