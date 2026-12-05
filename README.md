# Cursed!

A real-time multiplayer arena tag & survival web game.

## Planned Gameplay

- **Don't stay cursed:** One player becomes **Cursed**, while monsters hunt whoever holds the curse.
- **Pass the curse:** Tag another player to pass the curse (with a brief tag-back immunity window).
- **Survive:** Get caught by the monster and you're eliminated. Last survivor wins!
- **Monsters & Powerups:** The planned roster includes classic archetypes from the original (**Basic, Jumper, Glutton, Ghost, Possessor, Speed Demon, XLR8R, Hook**), more horror monsters, and arena powerups (**Speed**, **Size**, **Trap**, **Forcefield**).

## Tech Stack

- **UI & Lobby (`src/client/`):** React 19, TypeScript, Vite, Tailwind CSS
- **Arena Renderer:** HTML5 Canvas 2D running outside React's render cycle
- **Multiplayer Backend (`src/worker/`):** Cloudflare Workers, Hono, and SQLite-backed Durable Objects via `partyserver` (with `partysocket` on the client)
- **Shared Code (`src/shared/`):** Arena constants, movement physics, spawn positions, and message schemas; monster definitions are planned
- **Audio & Stats (planned):** Howler.js for SFX/music; Durable Object SQLite / Cloudflare D1 for team leaderboards

## Project Structure

```text
src/
├── client/   # React lobby and canvas renderer
├── worker/   # Cloudflare Worker and partyserver Durable Object game rooms
└── shared/   # Arena constants, room codes, and WebSocket protocol
```

## Local Development

Requires **Node.js 22.12+ on Node 22, Node 24, or Node 26+** and **Corepack** (`corepack enable`; install Corepack separately if your Node distribution does not include it). Everything (frontend HMR + local Cloudflare Workers & Durable Objects via `workerd`) runs in one command:

```bash
pnpm install
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173) in 2–4 browser tabs to test real-time multiplayer locally.
Each player receives a random adjective-animal name on connection, which they can edit in the room. Names must contain 1–32 characters, may be duplicated, and are reassigned on reconnect. Once all connected players are ready, anyone can start the room. New players cannot join after it starts, including players who refresh or reconnect; the room resets when everyone leaves. Rooms display the latest server-broadcast state for debugging, including PartySocket connection IDs, which are not authenticated identities. The debug view does not expose Durable Object internals or storage.
If the connection drops, room controls are disabled and the last snapshot may be stale. Leave Room remains available.
Starting shows a dot for each player at a server-assigned random position and randomly curses one player, marked with a gold ring. Touch another player to pass the curse; the previous holder is immune to receiving it for 1.5 seconds. A purple enemy chases the cursed player and costs anyone it touches one life. Players start with one life and spectate when it reaches zero; if the cursed player is eliminated or leaves, another surviving player is chosen. If a player survives a hit, surviving players and enemies reset their positions. Move with WASD or the arrow keys. The server simulates movement, enemy pursuit and collisions; the canvas predicts your movement and interpolates other entities. The debug view collapses but remains available to open. The curse currently has no effect on speed; win conditions are not implemented yet.
Each player and enemy has a server-controlled `velocity` (speed in arena pixels per second), currently fixed at 150 and 80 respectively.
Curse transfers and enemy hits require two arena pixels of overlap, giving players a little collision grace.
Idle lobbies can hibernate with connected sockets. Started rooms run a simulation loop until everyone is eliminated or leaves; an all-eliminated room remains finished if it hibernates. If the object restarts unexpectedly during play, it restores the started state, spawn positions, initial lives, and enemy, not current positions, remaining lives, curse transfers, or immunity; this is not match persistence or player reconnection.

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
