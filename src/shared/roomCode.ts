import { customAlphabet } from "nanoid";

export const ROOM_CODE_LENGTH = 6;
const ROOM_CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ROOM_CODE_REGEX = /^[A-Z]{6}$/;

export const generateRoomCode = customAlphabet(ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH);

export function normalizeRoomCode(input: string): string {
  return input.trim().toUpperCase();
}

export function isValidRoomCode(input: string): boolean {
  return ROOM_CODE_REGEX.test(normalizeRoomCode(input));
}

export function parseRoomCodeFromPath(pathname: string): string | null {
  const match = /^\/room\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  const code = normalizeRoomCode(match[1]);
  return isValidRoomCode(code) ? code : null;
}
