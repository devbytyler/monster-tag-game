# AGENTS.md — Cursed!

Architecture decisions, gameplay specs, performance patterns, and Cloudflare cost guardrails for **Cursed!**.

## 1. Project Identity & Context

- **Title:** **Cursed!**
- **Origin:** Modern real-time multiplayer web remake of a high-school C# WinForms game (_Book of the Dead / Demonic Pursuit / Monster Tag_, legacy repo at `~/tyler/MonsterTag`).
- **Theme:** Broad horror/monster roster — **not limited to demons**. Plan for diverse monster types (demons, zombies, werewolves, vampires, ghosts, etc.), each with distinct hunting mechanics.
- **Legacy Assets:** The original 6 sprites (winged demon background, red toothy monster, and 4 color-coded T-posing pixel characters) are embedded as base64 in `Form1.resx` and `Form2.resx` in the legacy repo and can be extracted if desired for retro/nostalgia skins.

## 2. Core Gameplay Loop

- **Tag-Survival ("Pass the Curse"):**
  - One random player starts **Cursed** (faster movement speed + visual indicator/aura).
  - The active monster(s) hunts whoever is currently **Cursed**.
  - Tagging another player transfers the curse and grants the previous holder a brief immunity cooldown so players don't instantly re-tag.
  - Contact with the monster eliminates the player. Surviving players advance through levels; the final survivor keeps playing until eliminated.
- **Original 8 Monster Archetypes (baseline to port & expand):**
  1. **Basic:** Standard acceleration and lunge.
  2. **Jumper:** Longer lunge/jump distance, lower base acceleration.
  3. **Glutton:** Grows physically larger on each increment instead of accelerating.
  4. **Ghost:** Invisible most of the time, blinking visible briefly on a timer.
  5. **Possessor:** No separate monster entity; periodically possesses a random player who eliminates others on contact.
  6. **Speed Demon:** No lunge, faster acceleration ramp.
  7. **XLR8R:** Shorter start delay and faster acceleration increment cadence.
  8. **Hook:** Stationary center threat firing targeted hooks (occasionally ultra-fast yellow hooks) that drag caught players back unless they break free.
- **Powerups:** Start with **Speed** (temporary speed boost); expand with the originally stubbed types (**Size**, **Trap**, **Forcefield**) and optional dash/arena obstacles.

## 3. Architecture & Separation of Concerns

Prioritize working gameplay and features first; leave visual design and graphics polish until last.

Cursed! is unreleased. Breaking changes are acceptable for now; backwards compatibility is not required.

Single TypeScript + Vite repository using `@cloudflare/vite-plugin` (`wrangler.json`).

### Directory Responsibilities

- `src/client/` — **UI Shell Only** (React 19 + Tailwind CSS):
  - Lobby, shareable room codes/URLs, monster picker/voting, live HUD, kill feed, scoreboard, spectator mode, settings.
  - Controls displayed side by side should have matching, appropriate heights and align even when validation messages are shown.
  - **CRITICAL:** Never render 60fps gameplay with React DOM elements or `useState` per frame.
- **Gameplay Canvas Layer (one canvas hosted by React):**
  - Use **PixiJS (v8)**, with its Canvas renderer as a fallback. Load and warm the renderer in the lobby, including sprites, pickup markers, and roster labels. Only the authoritative start snapshot assigns actual positions and the curse.
  - Run a standalone `requestAnimationFrame` loop completely outside React.
  - Communicate back to React **only via coarse events** (`roundStarted`, `cursedChanged`, `playerEliminated`, `matchEnded`, `rosterUpdated`).
- `src/worker/` — **Authoritative Multiplayer Backend**:
  - Cloudflare Worker (Hono) + **Durable Objects** using Cloudflare's **`partyserver`** library (with `partysocket` / `usePartySocket` on the client).
  - **1 game room = 1 Durable Object** routed via `routePartykitRequest`.
    - Idle lobbies use WebSocket hibernation; started rooms run an in-memory simulation loop until everyone leaves. After a restart, the prototype restores spawn positions and the initial cursed player (or picks another if they left), not current positions, curse transfers, or immunity. Replace this invariant with explicit hibernation-safe match state before positions can be absent during a match.
- `src/shared/` — **Shared Pure-TypeScript Simulation**:
  - Delta-time physics (`dt`), AABB/circle collision helpers, arena bounds, monster definitions, and WebSocket message schemas.
  - **Must have zero DOM/browser dependencies** so it runs identically in both the Durable Object (`workerd`) and the browser.
  - Stick to custom TS AABB/circle physics for crisp arcade feel and deterministic client-side prediction. Only consider `@dimforge/rapier2d-compat` if full rigid-body physics (knockback, bouncing) is added later.
- **Audio & Persistence (when added):**
  - **Howler.js** for SFX and dynamic tension music.
  - **Durable Object SQLite** or **Cloudflare D1** for persistent team leaderboards and match stats.

## 4. Real-Time Netcode Patterns

1. **Authoritative Fixed-Timestep Server Loop:** Run the simulation at 30–60Hz in the Durable Object using delta time (`dt`) — never frame-rate-dependent movement.
2. **Input-on-Change Protocol:** Clients send input messages **only when key state changes** (key down/up), not every frame.
3. **Authoritative Presentation by Default:** Draw the latest received positions without a playback delay. Client-side prediction and remote interpolation are experimental; opt in with `?smoothing=on`.
4. **Sparse Movement Snapshots:** Send indexed, changed render positions between full state changes. Presentation options must not change the simulation or network traffic.
5. **Defensive Bounds Checking:** Always validate player IDs, indices, and alive status (fixing legacy crashes like out-of-bounds player arrays or `Reset()` failing to pick a surviving player).

## 5. Cloudflare Free Plan & Cost Guardrails

The project targets **$0/month** on the **Cloudflare Workers Free plan** (~28.2 active room-hours/day via `13,000 GB-s/day` and `100,000 requests/day`).

- **SQLite Durable Objects Required:** Always declare Durable Object migrations with **`new_sqlite_classes`** in `wrangler.json` (KV-backed DOs are not available on the Free plan).
- **Billing Model Advantages:**
  - **Outbound WebSocket broadcasts are $0** (not metered as requests).
  - **Inbound WebSocket messages are metered at 20:1** (20 incoming messages = 1 billed request).
  - Primary cost meter is active wall-clock room duration (`128 MB × seconds`).
- **Mandatory Cost Rules:**
  1. **No zombie timers:** Always `clearTimeout` the game loop when a match ends or when the last player disconnects (`connections === 0`) so the Durable Object hibernates and stops consuming `GB-s`.
  2. **No storage writes in the tick loop:** Keep active match state purely in memory; only write to SQLite/D1 at match end (e.g., recording wins/stats).
  3. **Keep inbound traffic lean:** Send input deltas on key press/release rather than continuous 60Hz client streams.

## 6. Commands & Workflow

After code changes, run `pnpm validate` (fast parallel check). Run `pnpm deploy:check` after changing `wrangler.json`, build config, or before deploying.

- `pnpm dev` — Local Vite HMR + Cloudflare Workers/DO runtime (`workerd`) in one process (`http://localhost:5173`). Open multiple browser tabs to test multiplayer.
- `pnpm build` — `tsc -b && vite build`
- `pnpm validate` — Run `fmt:check`, `lint`, `typecheck`, `knip`, and `test` in parallel
- `pnpm deploy:check` — Build and `wrangler deploy --dry-run` to verify deploy readiness
- `pnpm lint` — Oxlint (`pnpm lint:fix` to auto-fix)
- `pnpm fmt` — Oxfmt (`pnpm fmt:check` to check formatting)
- `pnpm typecheck` — `tsc -b --noEmit`
- `pnpm knip` — Unused files, exports, and dependencies check
- `pnpm test` — Run unit tests with Vitest (`pnpm test:watch` for watch mode)
- `pnpm cf-typegen` — Regenerate `worker-configuration.d.ts` after changing `wrangler.json` bindings
- `pnpm deploy` — Deploy frontend + Worker/DOs together via `wrangler deploy`

## 7. Testing Strategy

Fast, layered testing designed to verify gameplay mechanics in milliseconds without spinning up a browser:

1. **Layer 1 — Headless Deterministic Simulation Tests (`src/shared/`, Vitest, runs on pre-commit):**
   - Keep all physics, collision detection, curse transfer/immunity, monster AI (all archetypes), powerups, and round/match transitions in `src/shared/` as pure TypeScript functions taking explicit `dt` and an injected seeded `rng` (never call `Math.random()` or `Date.now()` directly inside simulation code).
   - **Mechanic unit tests:** tag transfer + immunity cooldown, arena bounds clamping, AABB/circle collisions, powerup durations, and per-monster mechanics (lunge, growth, blink, possession, hooks).
   - **Multi-tick scenario tests:** step the simulation N ticks (`advanceTicks(state, inputs, ticks)`) to test end-to-end round sequences (tag → monster retargets → elimination → round reset → final survivor continues → elimination ends match).
   - **Prediction parity:** assert client-side prediction matches authoritative server simulation for identical input streams.
   - **Fuzz / soak tests:** simulate randomized multi-player matches across every monster archetype to catch NaNs, stuck rounds, or out-of-bounds crashes.

2. **Layer 2 — Multiplayer Room & Cost-Guardrail Tests (`src/worker/`, Vitest):**
   - Test room lifecycle (join/leave, monster voting, spectator mode), malformed client messages, and mid-round disconnects (including when the Cursed player drops) using a lightweight mock connection harness (or `@cloudflare/vitest-pool-workers` when testing real DO SQLite/hibernation).
   - **Cloudflare cost guardrails:** assert the tick interval is cleared on match end and when `connections === 0`, and that no storage writes occur inside the tick loop.

3. **Layer 3 — Minimal Browser E2E Smoke Tests (Playwright, on-demand / CI):**
   - Keep browser tests small and focused on what headless tests cannot verify: 2 tabs joining a room on `pnpm dev`, starting a match, rendering the canvas, sending keyboard inputs, and updating coarse React HUD events (`cursedChanged`, `playerEliminated`, `matchEnded`).

### Testability Rule

Keep the canvas renderer and React UI strictly read-only consumers of simulation state—if a gameplay mechanic can be verified headlessly in Layer 1, test it there.

Document reusable helper functions with an example of how to use them.
