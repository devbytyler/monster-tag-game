import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { RoomView } from "./RoomView";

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
});
