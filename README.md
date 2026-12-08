# Cursed!

A real-time multiplayer arena tag & survival web game.

## Planned Gameplay

- **Don't stay cursed:** One player becomes **Cursed**, while monsters hunt whoever holds the curse.
- **Pass the curse:** Tag another player to pass the curse (with a brief tag-back immunity window).
- **Survive:** Get caught by the monster and you're eliminated. Last survivor wins!
- **Monsters & Powerups:** The planned roster includes classic archetypes from the original (**Basic, Jumper, Glutton, Ghost, Possessor, Speed Demon, XLR8R, Hook**), more horror monsters, and additional arena powerups (**Size**, **Trap**, **Forcefield**).

## Tech Stack

- **UI & Lobby (`src/client/`):** React 19, TypeScript, Vite, Tailwind CSS
- **Arena Renderer:** PixiJS v8 running outside React's render cycle (WebGL with a Canvas 2D fallback)
- **Multiplayer Backend (`src/worker/`):** Cloudflare Workers, Hono, and SQLite-backed Durable Objects via `partyserver` (with `partysocket` on the client)
- **Shared Code (`src/shared/`):** Arena geometry, shared character stats and mods, player and enemy mechanics, deterministic match simulation, and message schemas
- **Audio & Stats (planned):** Howler.js for SFX/music; Durable Object SQLite / Cloudflare D1 for team leaderboards

## Project Structure

```text
src/
├── client/   # React lobby and canvas renderer
├── worker/   # Cloudflare Worker and partyserver Durable Object game rooms
└── shared/   # Match simulation, arena geometry, room codes, and WebSocket protocol
```

## Local Development

Requires **Node.js 22.12+ on Node 22, Node 24, or Node 26+** and **Corepack** (`corepack enable`; install Corepack separately if your Node distribution does not include it). Everything (frontend HMR + local Cloudflare Workers & Durable Objects via `workerd`) runs in one command:

```bash
pnpm install
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173) in 2–4 browser tabs to test real-time multiplayer locally.

To enable animated characters, copy the 100×100 split sheets without shadows into `src/client/assets/` before running `pnpm dev` or building the game:

- **Players:** `Soldier_Idle.png` and `Soldier_Walk.png` from [Zerie's Tiny RPG Character Asset Pack 01](https://zerie.itch.io/tiny-rpg-character-asset-pack).
- **Monsters:** `Blood Monster_A_Idle.png` and `Blood Monster_A_Walk.png` from [Zerie's Tiny RPG Character Asset Pack 02](https://zerie.itch.io/tiny-rpg-character-asset-pack-02).

Each player receives a random adjective-animal name on connection, which they can edit in the room. Names must contain 1–32 characters, may be duplicated, and are reassigned on reconnect. In the arena, each visible player is labeled with their name, even without sprites. Once all connected players are ready, anyone can start the room. Joining a game in progress, including after a refresh or reconnect, places you in the room as a spectator until the next game. Disconnecting forfeits your current game. The room resets when everyone leaves. Rooms display the latest server-broadcast state for debugging, including PartySocket connection IDs, which are not authenticated identities. The debug view does not expose Durable Object internals or storage.
If the connection drops, room controls are disabled and the last snapshot may be stale. You can return to the room from the game and leave the room. Movement inputs that arrive after the match ends are ignored.
The lobby loads PixiJS, warms both sprite sheets, and builds the reusable arena scene using the lobby roster and shared pickup and monster definitions. You can ready up once that is done. Only the server's start snapshot supplies actual spawn and pickup positions and the curse holder. The hunt starts after participating clients acknowledge their first frame; if someone disconnects or takes more than five seconds, the room cancels the start instead. The cursed player has a pulsing amber glow with rising sparks. With reduced motion enabled, the glow stays steady and the sparks are hidden. Touch another player to pass the curse; the previous holder is immune to receiving it for 1.5 seconds. A monster chases the cursed player and costs anyone it touches one health. Players start with one health and spectate when it reaches zero; if the cursed player is eliminated or leaves, another surviving player is chosen. If a player survives a hit, only that player respawns; other players and enemies are not reset. Move with WASD or the arrow keys. The server simulates movement, enemy pursuit and collisions. The canvas predicts your movement immediately and buffers a few server ticks to smooth other players and monsters over uneven connections. The debug view collapses but remains available to open. The curse currently has no effect on speed.
The button at the bottom of the arena sidebar returns you to the room. **Leave Game (Forfeit)** forfeits immediately but keeps you in the room as a spectator; spectators and players viewing the results can use **Exit** to return without leaving the room. In multiplayer, the last survivor wins, or there is no winner if everyone is eliminated at once. A solo game ends without a winner when the player is eliminated or forfeits. At game over, spectators already in the room stay there. Everyone must ready up again before starting another game.
The arena view scales down to fit the browser without changing the playfield's proportions, and stops growing at a laptop-sized width on larger displays. Where there is room for a sidebar, it matches the arena height and the two stay centered together. On narrower screens, the sidebar stacks below the arena. Your health or spectator status appears above the message board during play. Active mods appear below your health as matching pickup icons until they expire. Instant pickups such as extra health do not occupy an icon. The board shows the last eight server-confirmed events: pickups collected by players or enemies, new curse holders, respawns after surviving a hit, eliminations (including forfeits and disconnects), and the match result. Spectators joining in progress see the same recent history. Connection warnings and room errors appear on the board when it is visible, without becoming part of match history. The board remains visible on the arena results screen and starts fresh each match. History lives in memory only, and events travel separately from gameplay snapshots.
The clock at the top of the sidebar shows your time survived as minutes, seconds, and milliseconds (for example, `1:02.345`). It keeps counting through respawns, freezes when you are eliminated or the match ends, and resets on rematch.
Each player and enemy has a server-controlled `velocity` stat, initially 150 and 70 respectively, and an `acceleration` multiplier (1 for players, 1.05 for the default enemy). Movement speed is the velocity in arena pixels per second, floored at zero. While moving, velocity compounds by the acceleration multiplier per second; gained speed remains when movement stops or a player respawns. A temporary velocity boost contributes to acceleration while active, and its original amount is removed when it expires. Acceleration values must be finite and at least 1.
Four green haste pickups, one orange drag pickup, one pink life pickup, and one blue shield pickup are scattered across the arena at the start of each game. Haste grants players or monsters +50 velocity for 10 seconds; drag subtracts 50 for 10 seconds. Haste and drag have independent timers. Velocity can fall below zero, so excess drag still offsets boosts until it expires; characters never move backwards as a result. Life permanently adds one health for the current game; shield prevents monster hits for 10 seconds, without blocking life pickups. Monsters consume health pickups without an effect. Pickups do not respawn, and monsters do not seek them out.
Matches can supply a config to `createGame(players, random, config)` with an `enemies` array (each enemy has an `id`, `velocity`, and optional `acceleration`) and a `mods` array. Each mod has a `name`, a target `stat` (`velocity`, `acceleration`, or `health`), an `amount`, and a `time` in seconds. The message board uses that name for pickup announcements. A numeric amount adds to the stat (negative values subtract); `time: null` applies the change permanently without tracking an active mod. Temporary mods with the same name merge: their remaining times and numeric amounts add. An `amount: null` locks the stat against gameplay changes until the mod expires; lock durations stack without an amount. Permanent locks are not supported. Mod applications and expirations bypass locks, so a life pickup works under a shield, but a temporary health mod expiring to zero still eliminates the player. A mod name must consistently target the same stat and use either numeric amounts or a lock. A character without the target stat consumes the pickup without an effect. Pickup appearance is configured separately in the client.
Sprites are centered on their collision area. The amber curse glow and translucent blue shield bubble are visual effects only. Enemy hits, curse transfers, and pickup collection all require five arena pixels of overlap. Pickups still use an 18-pixel collision diameter to make them easier to collect without a separate collision rule. Arena walls still stop movement at the boundary.
For a damaging enemy hit, the arena briefly shows a single marker where the characters overlapped on the server, even if the player has already respawned or been eliminated. The marker is visual only and doesn't change hit timing or movement.
Idle lobbies can hibernate with connected sockets. The simulation loop stops when the game ends or everyone leaves. If the object restarts unexpectedly during play, it restores the started state, spawn positions, and enemy, but not current positions, remaining health from enemy hits, curse transfers, immunity, or mods; pickups are scattered anew. This is not match persistence or player resumption.

The WebSocket sends full snapshots for joins, gameplay state changes, and explicit resyncs. Between them it sends only changed player and enemy positions, addressed by roster index and rounded to 0.1 arena pixels. The server still simulates and checks collisions at full precision at 30 Hz. The debug panel refreshes at most ten times per second; enemy speed and acceleration in that panel come from the last full snapshot.

For latency comparisons, open the same room with `?smoothing=off` to render the latest authoritative positions for both local and remote entities. Measure cold-cache **lobby entry → Ready enabled** as well as **Start → first painted arena frame**, then measure steady-state **WebSocket payload bytes per second** at the same room size and input workload and **input → first authoritative movement update** separately. This switch changes rendering only, not the network protocol or simulation.

### Useful Scripts

- `pnpm dev` — Start Vite + local Cloudflare Workers runtime
- `pnpm build` — Type-check and build client + worker
- `pnpm validate` — Run format check, lint, type-check, knip, and tests in parallel
- `pnpm deploy:check` — Build and dry-run `wrangler deploy` to verify deploy readiness
- `pnpm lint` — Run Oxlint (`pnpm lint:fix` to auto-fix)
- `pnpm fmt` — Format code with Oxfmt (`pnpm fmt:check` to check formatting)
- `pnpm typecheck` — Type-check client, node, and worker projects
- `pnpm knip` — Detect unused files, exports, and dependencies
- `pnpm test` — Run unit tests with Vitest (`pnpm test:watch` for watch mode)
- `pnpm cf-typegen` — Regenerate `worker-configuration.d.ts` after editing `wrangler.json`
- `pnpm deploy` — Deploy to Cloudflare Workers (`pnpm exec wrangler login` once first)

## Hosting & Cost

Designed to run at **$0/month** on the **Cloudflare Workers Free plan** using SQLite-backed Durable Objects (~28 active room-hours/day free; outbound WebSocket broadcasts are free and inbound messages are metered 20:1). See `AGENTS.md` for architecture details and cost guardrails.
