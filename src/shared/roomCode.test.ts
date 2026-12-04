import { describe, expect, it } from "vitest";
import {
  ROOM_CODE_LENGTH,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  parseRoomCodeFromPath,
} from "./roomCode";

describe("roomCode", () => {
  it("generates a 6-character uppercase letter code", () => {
    for (let i = 0; i < 20; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(code).toMatch(/^[A-Z]{6}$/);
    }
  });

  it("normalizes whitespace and casing", () => {
    expect(normalizeRoomCode("  abCdEf ")).toBe("ABCDEF");
  });

  it("validates 6-letter case-insensitive codes only", () => {
    expect(isValidRoomCode("abcdef")).toBe(true);
    expect(isValidRoomCode("AbCdEf")).toBe(true);
    expect(isValidRoomCode("  XYZABC  ")).toBe(true);
    expect(isValidRoomCode("abcde")).toBe(false);
    expect(isValidRoomCode("abcdefg")).toBe(false);
    expect(isValidRoomCode("abc123")).toBe(false);
    expect(isValidRoomCode("abc-de")).toBe(false);
  });

  it("parses valid room codes from URL paths", () => {
    expect(parseRoomCodeFromPath("/room/abCdEf")).toBe("ABCDEF");
    expect(parseRoomCodeFromPath("/room/ABCDEF/")).toBe("ABCDEF");
    expect(parseRoomCodeFromPath("/")).toBeNull();
    expect(parseRoomCodeFromPath("/room/123456")).toBeNull();
    expect(parseRoomCodeFromPath("/room/short")).toBeNull();
    expect(parseRoomCodeFromPath("/other/ABCDEF")).toBeNull();
  });
});
