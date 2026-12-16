import { describe, expect, it } from "vitest";
import { updateStaminaMeter } from "./staminaMeter";

describe("stamina meter", () => {
  it("shows exhaustion while refilling and restores the normal state when usable", () => {
    const meter = { value: 100, dataset: {} };
    updateStaminaMeter(meter, 0, 5);
    expect(meter).toEqual({ value: 0, dataset: { exhausted: "true" } });
    updateStaminaMeter(meter, 60, 2);
    expect(meter).toEqual({ value: 60, dataset: { exhausted: "true" } });
    updateStaminaMeter(meter, 100, 0);
    expect(meter).toEqual({ value: 100, dataset: { exhausted: "false" } });
    updateStaminaMeter(meter, 40, 0);
    expect(meter).toEqual({ value: 40, dataset: { exhausted: "false" } });
  });
});
