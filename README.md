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

To try the first golem as a monster skin, open [the local game with `?monster=golem`](http://localhost:5173/?monster=golem) or add the parameter to a room URL. It changes only the art and loads one small atlas in the lobby; the default URL still uses the blood monster. Golem art is from CraftPix's [Free Golem Chibi 2D Game Sprites](https://craftpix.net/freebies/free-golems-chibi-2d-game-sprites/) under its [Freebie license](https://craftpix.net/file-licenses/).

Each player receives a random adjective-animal name on connection, which they can edit in the room. Names must contain 1–32 characters, may be duplicated, and are reassigned on reconnect. In the arena, each visible player is labeled with their name, even without sprites. Once all connected players are ready, anyone can start the room. Joining a game in progress, including after a refresh or reconnect, places you in the room as a spectator until the next game. Disconnecting forfeits your current game. The room resets when everyone leaves. Rooms display the latest server-broadcast state for debugging, including PartySocket connection IDs, which are not authenticated identities. The debug view does not expose Durable Object internals or storage.
If the connection drops, room controls are disabled and the last snapshot may be stale. You can return to the room from the game and leave the room. Movement inputs that arrive after the match ends are ignored.
The lobby loads PixiJS, warms the selected sprite sheets, and builds the reusable arena scene using the lobby roster and shared pickup and monster definitions. You can ready up once that is done. Only the server's start snapshot supplies actual spawn and pickup positions and the curse holder. The hunt starts after participating clients render and acknowledge the opening frame. Foreground tabs give it a chance to paint; background tabs render it once without waiting for animation frames. If someone disconnects or takes more than five seconds, the room cancels the start instead. The cursed player has a pulsing amber glow with rising sparks. With reduced motion enabled, the glow stays steady and the sparks are hidden. Touch another player to pass the curse; the previous holder is immune to receiving it for 1.5 seconds. Monsters chase the cursed player and cost anyone they touch one health. Players start with one health and spectate when it reaches zero; if the cursed player is eliminated or leaves, another surviving player is chosen. Players and enemies spawn at random spots inside the arena, with at least 30 arena pixels between their collision circles. If a player survives a hit, only that player finds a new spot under the same rules; other players and enemies are not reset. Move with WASD or the arrow keys. The server simulates movement, enemy pursuit and collisions, and the canvas draws the latest positions as they arrive. The debug view collapses but remains available to open. The curse currently has no effect on speed.
The button at the bottom of the arena sidebar returns you to the room. **Leave Game (Forfeit)** forfeits immediately but keeps you in the room as a spectator; spectators and players viewing the results can use **Exit** to return without leaving the room. In multiplayer, the last survivor wins, or there is no winner if everyone is eliminated at once. A solo game ends without a winner when the player is eliminated or forfeits. At game over, spectators already in the room stay there. Everyone must ready up again before starting another game.
The arena view scales down to fit the browser without changing the playfield's proportions, and stops growing at a laptop-sized width on larger displays. Where there is room for a sidebar, it matches the arena height and the two stay centered together. On narrower screens, the sidebar stacks below the arena. Your health or spectator status appears above the message board during play. Active mods appear below your health as matching pickup icons until they expire. Instant pickups such as extra health do not occupy an icon. The board shows the last eight server-confirmed events: enemy spawns (`golem spawned`), pickups collected by players or enemies, new curse holders, respawns after surviving a hit, eliminations (including forfeits and disconnects), and the match result. Spectators joining in progress see the same recent history. Connection warnings and room errors appear on the board when it is visible, without becoming part of match history. The board remains visible on the arena results screen and starts fresh each match. History lives in memory only, and events travel separately from gameplay snapshots.
The clock at the top of the sidebar shows your time survived as minutes, seconds, and milliseconds (for example, `1:02.345`). It keeps counting through respawns, freezes when you are eliminated or the match ends, and resets on rematch.
Each player and enemy has a server-controlled `velocity` in arena pixels per second, initially 150 for players and 45 to 55 for each default enemy. Their `acceleration` is the percentage by which speed grows per second while moving: 0% for players and 2.5% for default enemies. Enemy stats are sampled independently when they spawn. Growth compounds over time; gained speed remains when movement stops or a player respawns. Movement speed is floored at zero. A temporary velocity boost contributes to acceleration while active, and its original amount is removed when it expires. Acceleration values must be finite and nonnegative; acceleration mods add or subtract percentage points.
One randomly chosen life, shield, drag, or haste pickup spawns approximately every three seconds, including the first. Haste grants players or monsters +50 velocity for 10 seconds; drag subtracts 50 for 10 seconds. Haste and drag have independent timers. Velocity can fall below zero, so excess drag still offsets boosts until it expires; characters never move backwards as a result. Life permanently adds one health for the current game; shield prevents monster hits for 10 seconds, without blocking life pickups. Monsters consume health pickups without an effect and do not seek them out.
Matches can supply a config to `createGame(players, random, config)` with an `enemies` iterable (each enemy has a `velocity` and optional `name` and `acceleration`) and a `mods` iterable. Enemy names default to `enemy`, may be shared, and cannot be blank; the message board uses them for spawn and pickup announcements. Each mod has a `name`, a target `stat` (`velocity`, `acceleration`, or `health`), an `amount`, and a `time` in seconds. The message board uses that name for pickup announcements. A numeric amount adds to the stat (negative values subtract); `time: null` applies the change permanently without tracking an active mod. Temporary mods with the same name merge: their remaining times and numeric amounts add. An `amount: null` locks the stat against gameplay changes until the mod expires; lock durations stack without an amount. Permanent locks are not supported. Mod applications and expirations bypass locks, so a life pickup works under a shield, but a temporary health mod expiring to zero still eliminates the player. A mod name must consistently target the same stat and use either numeric amounts or a lock. A character without the target stat consumes the pickup without an effect. Pickup appearance is configured separately in the client.
Enemy velocity and acceleration can instead use `ish(value, spread)` from `src/shared/ish.ts`. The spread defaults to 10% of the absolute value, so `ish(50)` samples uniformly from 45 inclusive to 55 exclusive; `ish(2.5)` samples from 2.25% inclusive to 2.75% exclusive. A zero spread returns the exact value. The entire range must satisfy the stat's limits. Sampling uses the injected random source when enemies are created, not on each tick; restored games resample enemies.
For enemies that spawn immediately, use `repeat()` from `src/shared/repeat.ts`:

```ts
enemies: repeat(5, () => ({
  name: "golem",
  velocity: ish(50),
  acceleration: ish(2.5),
})),
```

It defines entries lazily and can be iterated again for previews, matches, and restoration; all five enemies still spawn at the start. Keep the callback deterministic and free of side effects, since it runs on each iteration. Custom enemy arrays also work. Any custom iterable must likewise produce a fresh sequence on each iteration.

Mods can mix individual definitions with `repeat()`:

```ts
mods: [
  repeat(4, () => ({ name: "haste", stat: "velocity", amount: 50, time: 10 })),
  { name: "life", stat: "health", amount: 1, time: null },
],
```

These are also defined lazily but all spawn at the start. Mod iterables and callbacks must be reusable and deterministic for previews, matches, and restoration.

Use `every()` for timed pickups, for example:

```ts
mods: [every(3, { name: "life", stat: "health", amount: 1, time: null })],
```

The first pickup appears after three seconds; further pickups appear every three seconds whether previous ones were collected or not. `every(ish(3), ...)` independently varies each delay. Scheduled pickups appear at random positions and can be collected starting on the next tick. Like enemy schedules, they stop at match end and reset on room restoration.

Use `sample` for immediate or scheduled pickups, just as for enemies:

```ts
mods: [every(ish(3), sample([
  { name: "life", stat: "health", amount: 1, time: null },
  { name: "haste", stat: "velocity", amount: 50, time: 10 },
]))],
```

Each spawn chooses independently. All alternatives are validated together, and the lobby warms the appearance of every possible pickup.

The default enemy list uses `every` from `src/shared/every.ts` and `sample` from `src/shared/sample.ts`:

```ts
enemies: [every(ish(1), sample([
  { name: "golem", velocity: ish(50), acceleration: 2.5 },
  { name: "demon", velocity: ish(50), acceleration: 2.5 },
  { name: "creature", velocity: ish(50), acceleration: 2.5 },
]))],
```

`sample` describes a nonempty array of equally likely choices; the simulation chooses independently at each spawn using its injected random source. It also works for immediate enemies, for example `enemies: [sample([{ name: "golem", velocity: 50 }, { name: "ghost", velocity: 40 }])]`. All choices are validated before the game starts.

Each delay is sampled independently from 0.9 seconds inclusive to 1.1 seconds exclusive, including the first; `every(1, ...)` uses an exact interval instead. The game assigns each enemy a unique ID (`enemy-1`, `enemy-2`, and so on) when it spawns. Spawned enemies use a safe position and their stats are sampled at spawn time. Intervals are in seconds and their entire range must be at least one simulation tick; spawning happens at the end of the tick reaching the deadline. If no safe position is available, the server logs a warning and retries after a newly sampled interval rather than accumulating missed spawns. No extra timers are used. A room restart resets the schedule along with enemies and pickups, consistent with the prototype's current restoration behavior.
Sprites are centered on their collision area. The amber curse glow and translucent blue shield bubble are visual effects only. Enemy hits, curse transfers, and pickup collection all require five arena pixels of overlap. Pickups still use an 18-pixel collision diameter to make them easier to collect without a separate collision rule. Arena walls still stop movement at the boundary.
For a damaging enemy hit, the arena briefly shows a single marker where the characters overlapped on the server, even if the player has already respawned or been eliminated. The marker is visual only and doesn't change hit timing or movement.
Idle lobbies can hibernate with connected sockets. The simulation loop stops when the game ends or everyone leaves. If the object restarts unexpectedly during play, it restores the started state and saved player spawn positions, then spawns enemies and pickups anew. It does not restore current positions, remaining health from enemy hits, curse transfers, immunity, or mods. This is not match persistence or player resumption.

The WebSocket sends full snapshots for joins, gameplay state changes, and explicit resyncs. Between them it sends only changed player and enemy positions, addressed by roster index and rounded to 0.1 arena pixels. The server still simulates and checks collisions at full precision at 30 Hz. The debug panel refreshes at most ten times per second; enemy speed and acceleration in that panel come from the last full snapshot.

The arena renders the latest authoritative positions by default. To compare with experimental local prediction and buffered remote interpolation, use `?smoothing=on`; `?smoothing=off` still explicitly selects the default. Measure cold-cache **lobby entry → Ready enabled** as well as **Start → first painted arena frame**, then measure steady-state **WebSocket payload bytes per second** at the same room size and input workload and **input → first authoritative movement update** separately. This switch changes rendering only, not the network protocol or simulation.

### Production Network Benchmark

```bash
pnpm bench:network --url https://monster-tag-game.tylerstephens814.workers.dev > prod.json
pnpm bench:network --url http://localhost:5173 > local.json
jq '.summary' prod.json
```

Run both from the same machine and network. Each run uses five fresh solo rooms by default (`--trials 1-20`), pairs eight lobby WebSocket pings with HTTP requests to the Worker-only `/api/` route, and sends one move while recording the first 60 server ticks of each match. It acknowledges the prepared arena immediately: this is a transport benchmark, not a measure of browser download, GPU work, or first paint. Spawn positions vary as in normal play; early eliminations and failures remain in the report, and errors or unclosed sockets give a nonzero exit status. It uses no credentials, changes no deployment settings, and closes each room before starting the next.

The JSON records the client asset fingerprint, HTTP and WebSocket ingress (`cf-ray` when available), raw samples, and p50/p95/max with sample counts. Use the same Node version for comparisons: WebSocket open time includes connection negotiation, and some versions try HTTP/2 before falling back to HTTP/1.1. When Node exposes the transport events, the report lists each attempt and the time from the final transport being ready to the WebSocket opening.

For consecutive ticks, compare the room's elapsed-time gap with the arrival gap: a long server gap was already present when the snapshots were produced; a larger arrival gap measures additional delivery or client scheduling delay. This comparison needs no synchronized clocks. Skipped snapshot numbers are reported separately because the server can intentionally omit unchanged updates. `snapshotPayloadBytesPerSecond` covers snapshot text only, not feed messages, framing, or encryption. The reused HTTP timings are a Worker-only reference, not a matched WebSocket control; don't subtract them from room RTT or read ingress as the Durable Object's location.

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
